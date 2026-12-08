"""Tests for license-based filtering functionality."""

import pytest
from typing import Any
from unittest.mock import Mock, AsyncMock

from py.services.base_model_service import BaseModelService
from py.utils.civitai_utils import build_license_flags
from py.utils.models import BaseModelMetadata


class DummyModelService(BaseModelService):
    """Dummy implementation of BaseModelService for testing."""
    
    def __init__(self):
        super().__init__(
            model_type="test",
            scanner=Mock(),
            metadata_class=BaseModelMetadata,
            settings_provider=Mock(),
        )
        # Mock the required attributes
        self.model_type = "test"
        self.scanner = Mock()
        self.metadata_class = Mock()
        self.settings = Mock()
        self.cache_repository = Mock()
        self.filter_set = Mock()
        self.search_strategy = Mock()
        
        # Mock the scanner's get_cached_data to return a mock cache
        async def mock_get_cached_data():
            cache_mock = Mock()
            cache_mock.get_sorted_data = AsyncMock(return_value=[])
            return cache_mock
        
        self.scanner.get_cached_data = mock_get_cached_data

    async def format_response(self, model_data: dict[str, Any]) -> dict[str, Any]:
        """Required abstract method implementation."""
        return model_data


@pytest.mark.asyncio
async def test_credit_required_filter():
    """Test the credit required filtering logic."""
    service = DummyModelService()
    
    # Create test data with different license flags
    test_data = [
        # Model requiring credit (allowNoCredit = False)
        {"file_path": "model1.safetensors", "license_flags": build_license_flags({"allowNoCredit": False})},
        # Model not requiring credit (allowNoCredit = True) 
        {"file_path": "model2.safetensors", "license_flags": build_license_flags({"allowNoCredit": True})},
        # Model with default license flags (allowNoCredit = True by default)
        {"file_path": "model3.safetensors", "license_flags": build_license_flags(None)},
    ]
    
    # Test credit_required=True (should return models that require credit - allowNoCredit=False)
    filtered = await service._apply_credit_required_filter(test_data, credit_required=True)
    assert len(filtered) == 1
    assert filtered[0]["file_path"] == "model1.safetensors"
    
    # Test credit_required=False (should return models that don't require credit - allowNoCredit=True)
    filtered = await service._apply_credit_required_filter(test_data, credit_required=False)
    assert len(filtered) == 2
    file_paths = {item["file_path"] for item in filtered}
    assert file_paths == {"model2.safetensors", "model3.safetensors"}


@pytest.mark.asyncio
async def test_allow_selling_filter():
    """Test the allow selling generated content filtering logic."""
    service = DummyModelService()
    
    # CommercialUse values are independent — Sell does NOT imply Image.
    test_data = [
        {"file_path": "model1.safetensors", "license_flags": build_license_flags({"allowCommercialUse": ["Image"]})},
        {"file_path": "model2.safetensors", "license_flags": build_license_flags({"allowCommercialUse": ["RentCivit"]})},
        {"file_path": "model3.safetensors", "license_flags": build_license_flags(None)},
        {"file_path": "model4.safetensors", "license_flags": build_license_flags({"allowCommercialUse": ["Sell"]})},
        {"file_path": "model5.safetensors", "license_flags": build_license_flags({"allowCommercialUse": []})},
    ]
    
    # Test allow_selling=True (should return only models with the Image permission)
    filtered = await service._apply_allow_selling_filter(test_data, allow_selling=True)
    assert len(filtered) == 1  # only model1 has Image permission
    file_paths = {item["file_path"] for item in filtered}
    assert file_paths == {"model1.safetensors"}
    
    # Test allow_selling=False (should return models without the Image permission)
    filtered = await service._apply_allow_selling_filter(test_data, allow_selling=False)
    assert len(filtered) == 4  # model2, model3, model4, model5
    file_paths = {item["file_path"] for item in filtered}
    assert file_paths == {"model2.safetensors", "model3.safetensors", "model4.safetensors", "model5.safetensors"}


@pytest.mark.asyncio
async def test_combined_filters():
    """Test combining both credit required and allow selling filters."""
    service = DummyModelService()
    
    # Create test data
    test_data = [
        # Requires credit AND allows selling
        {"file_path": "model1.safetensors", "license_flags": build_license_flags({
            "allowNoCredit": False,
            "allowCommercialUse": ["Image"]
        })},
        # Requires credit AND doesn't allow selling
        {"file_path": "model2.safetensors", "license_flags": build_license_flags({
            "allowNoCredit": False,
            "allowCommercialUse": ["Rent"]
        })},
        # Doesn't require credit AND allows selling
        {"file_path": "model3.safetensors", "license_flags": build_license_flags({
            "allowNoCredit": True,
            "allowCommercialUse": ["Image"]
        })},
        # Doesn't require credit AND doesn't allow selling
        {"file_path": "model4.safetensors", "license_flags": build_license_flags({
            "allowNoCredit": True,
            "allowCommercialUse": ["Rent"]
        })},
    ]
    
    # First apply credit_required=True filter (requires credit)
    filtered = await service._apply_credit_required_filter(test_data, credit_required=True)
    assert len(filtered) == 2
    file_paths = {item["file_path"] for item in filtered}
    assert file_paths == {"model1.safetensors", "model2.safetensors"}
    
    # Then apply allow_selling=True filter (allows selling) to the result
    filtered = await service._apply_allow_selling_filter(filtered, allow_selling=True)
    assert len(filtered) == 1
    assert filtered[0]["file_path"] == "model1.safetensors"
    
    # Test the other combination
    # First apply credit_required=False filter (doesn't require credit)
    filtered = await service._apply_credit_required_filter(test_data, credit_required=False)
    assert len(filtered) == 2
    file_paths = {item["file_path"] for item in filtered}
    assert file_paths == {"model3.safetensors", "model4.safetensors"}
    
    # Then apply allow_selling=False filter (doesn't allow selling) to the result
    filtered = await service._apply_allow_selling_filter(filtered, allow_selling=False)
    assert len(filtered) == 1
    assert filtered[0]["file_path"] == "model4.safetensors"

@pytest.mark.asyncio
async def test_license_permissions_filter():
    """Fine-grained permission filters test the matching license_flags bit.

    ``genServices`` is the OR of ``RentCivit`` and ``Rent``; the other keys
    map to a single bit. Items without cached flags keep the all-permissions
    default (127), matching the two legacy license filters.
    """
    service = DummyModelService()

    test_data = [
        # CivitAI defaults: Sell, no credit, merges, different merge terms.
        {"file_path": "default.safetensors", "license_flags": build_license_flags(None)},
        # Nothing granted.
        {"file_path": "none.safetensors", "license_flags": build_license_flags({
            "allowNoCredit": False,
            "allowCommercialUse": [],
            "allowDerivatives": False,
            "allowDifferentLicense": False,
        })},
        # Sell the model only.
        {"file_path": "sell-model.safetensors", "license_flags": build_license_flags({
            "allowCommercialUse": ["Sell"]
        })},
        # CivitAI-hosted generation only.
        {"file_path": "rent-civit.safetensors", "license_flags": build_license_flags({
            "allowCommercialUse": ["RentCivit"]
        })},
        # Third-party generation services only.
        {"file_path": "rent.safetensors", "license_flags": build_license_flags({
            "allowCommercialUse": ["Rent"]
        })},
        # Merges and different merge permissions denied.
        {"file_path": "no-merges.safetensors", "license_flags": build_license_flags({
            "allowDerivatives": False,
            "allowDifferentLicense": False,
        })},
        # No cached license_flags at all.
        {"file_path": "missing.safetensors"},
    ]

    async def filtered_paths(permissions):
        filtered = await service._apply_license_permissions_filter(test_data, permissions)
        return {item["file_path"] for item in filtered}

    assert await filtered_paths({"sellModel": "include"}) == {
        "default.safetensors",
        "sell-model.safetensors",
        "no-merges.safetensors",
        "missing.safetensors",
    }
    assert await filtered_paths({"sellModel": "exclude"}) == {
        "none.safetensors",
        "rent-civit.safetensors",
        "rent.safetensors",
    }

    # Generation services cover both CivitAI (RentCivit) and Rent.
    assert await filtered_paths({"genServices": "include"}) == {
        "rent-civit.safetensors",
        "rent.safetensors",
        "missing.safetensors",
    }
    assert await filtered_paths({"genServices": "exclude"}) == {
        "default.safetensors",
        "none.safetensors",
        "sell-model.safetensors",
        "no-merges.safetensors",
    }

    assert await filtered_paths({"merges": "include"}) == {
        "default.safetensors",
        "sell-model.safetensors",
        "rent-civit.safetensors",
        "rent.safetensors",
        "missing.safetensors",
    }
    assert await filtered_paths({"merges": "exclude"}) == {
        "none.safetensors",
        "no-merges.safetensors",
    }

    assert await filtered_paths({"mergeRelicense": "include"}) == {
        "default.safetensors",
        "sell-model.safetensors",
        "rent-civit.safetensors",
        "rent.safetensors",
        "missing.safetensors",
    }
    assert await filtered_paths({"mergeRelicense": "exclude"}) == {
        "none.safetensors",
        "no-merges.safetensors",
    }

    # Multiple permissions combine with AND.
    assert await filtered_paths({"sellModel": "include", "genServices": "exclude"}) == {
        "default.safetensors",
        "sell-model.safetensors",
        "no-merges.safetensors",
    }

    # Unknown keys/states are ignored rather than excluding everything.
    assert len(await filtered_paths({"bogus": "include"})) == len(test_data)
    assert len(await filtered_paths({"sellModel": "maybe"})) == len(test_data)
    assert len(await filtered_paths({})) == len(test_data)
