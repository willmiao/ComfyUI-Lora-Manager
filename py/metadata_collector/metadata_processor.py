import json
import logging
import os
from .constants import IMAGES

# Check if running in standalone mode
standalone_mode = os.environ.get("LORA_MANAGER_STANDALONE", "0") == "1" or os.environ.get("HF_HUB_DISABLE_TELEMETRY", "0") == "0"

from .constants import MODELS, PROMPTS, SAMPLING, LORAS, SIZE, IS_SAMPLER, OVERWRITE
from .node_extractors import NODE_EXTRACTORS, _get_variable_name

logger = logging.getLogger(__name__)

# Keys that identify metadata hint marks stored in node.properties.lm_marker_role
_META_MARK_PREFIX = "meta_"
_MARK_PRIMARY_MODEL = "primary_model"
_MARK_PRIMARY_SAMPLER = "primary_sampler"
_MARK_POSITIVE_PROMPT = "positive_prompt"
_MARK_NEGATIVE_PROMPT = "negative_prompt"

class MetadataProcessor:
    """Process and format collected metadata"""

    @staticmethod
    def _get_user_marks(metadata):
        """Scan workflow nodes (from extra_data.extra_pnginfo.workflow) for user-assigned
        metadata hint marks stored in node.properties.lm_marker_role.

        Returns a dict mapping mark type keys to node IDs.
        Example: {'primary_model': '42', 'primary_sampler': '17'}
        """
        marks: dict[str, str] = {}

        # Primary source: extra_data.extra_pnginfo.workflow.nodes (has full properties)
        extra_data = metadata.get("extra_data")
        if extra_data and isinstance(extra_data, dict):
            extra_pnginfo = extra_data.get("extra_pnginfo", {})
            if isinstance(extra_pnginfo, dict):
                workflow = extra_pnginfo.get("workflow", {})
                nodes = workflow.get("nodes", [])
                for node in nodes:
                    node_id = str(node.get("id", ""))
                    role = node.get("properties", {}).get("lm_marker_role", "")
                    if role.startswith(_META_MARK_PREFIX):
                        mark_type = role[len(_META_MARK_PREFIX):]
                        if mark_type in marks:
                            logger.warning(
                                "Duplicate meta hint '%s': node %s (previous: %s), "
                                "last match wins",
                                mark_type, node_id, marks[mark_type],
                            )
                        marks[mark_type] = node_id

        # Fallback: try prompt.original_prompt (API-only submissions may not have workflow)
        if not marks:
            prompt = metadata.get("current_prompt")
            if prompt and getattr(prompt, "original_prompt", None):
                for node_id, node_data in prompt.original_prompt.items():
                    role = node_data.get("properties", {}).get("lm_marker_role", "")
                    if role.startswith(_META_MARK_PREFIX):
                        mark_type = role[len(_META_MARK_PREFIX):]
                        marks[mark_type] = node_id

        return marks

    @staticmethod
    def _get_upstream_node_ids(metadata, node_id):
        """Return the IDs of every node that feeds node_id, nearest first.

        Returns an empty list when the graph cannot be followed completely:
        node_id is unknown, or a link ends at a missing node or at a GetNode,
        whose source is not part of the API prompt.
        """
        prompt = metadata.get("current_prompt")
        graph = getattr(prompt, "original_prompt", None) or {}
        if node_id not in graph:
            return []

        upstream = [node_id]
        for current_id in upstream:
            for value in graph[current_id].get("inputs", {}).values():
                # Input connections are formatted as [node_id, output_index]
                if not isinstance(value, list) or len(value) != 2:
                    continue
                source_id = str(value[0])
                if source_id in upstream:
                    continue
                if graph.get(source_id, {}).get("class_type", "GetNode") == "GetNode":
                    return []
                upstream.append(source_id)
        return upstream

    @staticmethod
    def find_primary_sampler(metadata, downstream_id=None):
        """
        Find the primary KSampler node that executed before the given downstream node
        
        Parameters:
        - metadata: The workflow metadata
        - downstream_id: Optional ID of a downstream node to help identify the specific primary sampler
        """
        if downstream_id is None:
            if IMAGES in metadata and "first_decode" in metadata[IMAGES]:
                downstream_id = metadata[IMAGES]["first_decode"]["node_id"]
                
        # If we have a downstream_id and execution_order, use it to narrow down potential samplers
        if downstream_id and "execution_order" in metadata:
            execution_order = metadata["execution_order"]
            
            # Find the index of the downstream node in the execution order
            if downstream_id in execution_order:
                downstream_index = execution_order.index(downstream_id)
                
                # Extract all sampler nodes that executed before the downstream node
                candidate_samplers = {}
                for i in range(downstream_index):
                    node_id = execution_order[i]
                    # Use IS_SAMPLER flag to identify true sampler nodes
                    if node_id in metadata.get(SAMPLING, {}) and metadata[SAMPLING][node_id].get(IS_SAMPLER, False):
                        candidate_samplers[node_id] = metadata[SAMPLING][node_id]
                
                    # If we found candidate samplers, apply primary sampler logic to these candidates only
                    
                    # PRE-PROCESS: Ensure all candidate samplers have their parameters populated
                    # This is especially important for SamplerCustomAdvanced which needs tracing
                    prompt = metadata.get("current_prompt")
                    for node_id in candidate_samplers:
                        # If a sampler is missing common parameters like steps or denoise, 
                        # try to populate them using tracing before ranking
                        sampler_info = candidate_samplers[node_id]
                        params = sampler_info.get("parameters", {})
                        
                        if prompt and (params.get("steps") is None or params.get("denoise") is None):
                            # Create a temporary params dict to use the handler
                            temp_params = {
                                "steps": params.get("steps"),
                                "denoise": params.get("denoise"),
                                "sampler": params.get("sampler_name"),
                                "scheduler": params.get("scheduler")
                            }
                            
                            # Check if it's SamplerCustomAdvanced
                            if prompt.original_prompt and node_id in prompt.original_prompt:
                                if prompt.original_prompt[node_id].get("class_type") == "SamplerCustomAdvanced":
                                    MetadataProcessor.handle_custom_advanced_sampler(metadata, prompt, node_id, temp_params)
                                    
                                    # Update the actual parameters with found values
                                    params["steps"] = temp_params.get("steps")
                                    params["denoise"] = temp_params.get("denoise")
                                    if temp_params.get("sampler"):
                                        params["sampler_name"] = temp_params.get("sampler")
                                    if temp_params.get("scheduler"):
                                        params["scheduler"] = temp_params.get("scheduler")

                    # Collect potential primary samplers based on different criteria
                    custom_advanced_samplers = []
                    advanced_add_noise_samplers = []
                    high_denoise_samplers = []
                    max_denoise = -1
                    high_denoise_id = None
                    
                    # First, check for SamplerCustomAdvanced among candidates
                    if prompt and prompt.original_prompt:
                        for node_id in candidate_samplers:
                            node_info = prompt.original_prompt.get(node_id, {})
                            if node_info.get("class_type") == "SamplerCustomAdvanced":
                                custom_advanced_samplers.append(node_id)
                    
                    # Next, check for KSamplerAdvanced with add_noise="enable" among candidates
                    for node_id, sampler_info in candidate_samplers.items():
                        parameters = sampler_info.get("parameters", {})
                        add_noise = parameters.get("add_noise")
                        if add_noise == "enable":
                            advanced_add_noise_samplers.append(node_id)
                    
                    # Find the sampler with highest denoise value among candidates
                    for node_id, sampler_info in candidate_samplers.items():
                        parameters = sampler_info.get("parameters", {})
                        denoise = parameters.get("denoise")
                        if denoise is not None and denoise > max_denoise:
                            max_denoise = denoise
                            high_denoise_id = node_id
                    
                    if high_denoise_id:
                        high_denoise_samplers.append(high_denoise_id)
                    
                    # Combine all potential primary samplers
                    potential_samplers = custom_advanced_samplers + advanced_add_noise_samplers + high_denoise_samplers
                    
                    # Find the first potential primary sampler (prefer base sampler over refine)
                    # Use forward search to prioritize the first one in execution order
                    for i in range(downstream_index):
                        node_id = execution_order[i]
                        if node_id in potential_samplers:
                            return node_id, candidate_samplers[node_id]
                    
                    # If no potential sampler found from our criteria, return the first sampler
                    if candidate_samplers:
                        for i in range(downstream_index):
                            node_id = execution_order[i]
                            if node_id in candidate_samplers:
                                return node_id, candidate_samplers[node_id]
        
        # If no downstream_id provided or no suitable sampler found, fall back to original logic
        primary_sampler = None
        primary_sampler_id = None
        max_denoise = -1
        
        # First, check for SamplerCustomAdvanced
        prompt = metadata.get("current_prompt")
        if prompt and prompt.original_prompt:
            for node_id, node_info in prompt.original_prompt.items():
                if node_info.get("class_type") == "SamplerCustomAdvanced":
                    # Check if the node is in SAMPLING and has IS_SAMPLER flag
                    if node_id in metadata.get(SAMPLING, {}) and metadata[SAMPLING][node_id].get(IS_SAMPLER, False):
                        return node_id, metadata[SAMPLING][node_id]
        
        # Next, check for KSamplerAdvanced with add_noise="enable" using IS_SAMPLER flag
        for node_id, sampler_info in metadata.get(SAMPLING, {}).items():
            # Skip if not marked as a sampler
            if not sampler_info.get(IS_SAMPLER, False):
                continue
                
            parameters = sampler_info.get("parameters", {})
            add_noise = parameters.get("add_noise")
            if add_noise == "enable":
                primary_sampler = sampler_info
                primary_sampler_id = node_id
                break
        
        # If no specialized sampler found, find the sampler with highest denoise value
        if primary_sampler is None:
            for node_id, sampler_info in metadata.get(SAMPLING, {}).items():
                # Skip if not marked as a sampler
                if not sampler_info.get(IS_SAMPLER, False):
                    continue
                    
                parameters = sampler_info.get("parameters", {})
                denoise = parameters.get("denoise")
                if denoise is not None and denoise > max_denoise:
                    max_denoise = denoise
                    primary_sampler = sampler_info
                    primary_sampler_id = node_id

        # Last resort: any registered sampler. Samplers without a denoise or
        # add_noise parameter (e.g. multi-stage samplers like KreaTwoStageSampler)
        # are not caught by the criteria above. Prefer execution order so the
        # first executed sampler wins, matching the downstream_id branch.
        if primary_sampler is None:
            sampler_ids = [
                node_id
                for node_id, sampler_info in metadata.get(SAMPLING, {}).items()
                if sampler_info.get(IS_SAMPLER, False)
            ]
            if sampler_ids:
                if downstream_id and "execution_order" in metadata:
                    for node_id in metadata["execution_order"]:
                        if node_id in sampler_ids:
                            return node_id, metadata[SAMPLING][node_id]
                primary_sampler_id = sampler_ids[0]
                primary_sampler = metadata[SAMPLING][sampler_ids[0]]
                
        return primary_sampler_id, primary_sampler
    
    @staticmethod
    def trace_node_input(prompt, node_id, input_name, target_class=None, max_depth=10):
        """
        Trace an input connection from a node to find the source node
        
        Parameters:
        - prompt: The prompt object containing node connections
        - node_id: ID of the starting node
        - input_name: Name of the input to trace
        - target_class: Optional class name to search for (e.g., "CLIPTextEncode")
        - max_depth: Maximum depth to follow the node chain to prevent infinite loops
        
        Returns:
        - node_id of the found node, or None if not found
        """
        if not prompt or not prompt.original_prompt or node_id not in prompt.original_prompt:
            return None
            
        # For depth tracking
        current_depth = 0
        
        current_node_id = node_id
        current_input = input_name
        
        # If we're just tracing to origin (no target_class), keep track of the last valid node
        last_valid_node = None
        
        while current_depth < max_depth:
            if current_node_id not in prompt.original_prompt:
                return last_valid_node if not target_class else None
                
            node_inputs = prompt.original_prompt[current_node_id].get("inputs", {})
            if current_input not in node_inputs:
                # We've reached a node without the specified input - this is our origin node
                # if we're not looking for a specific target_class
                return current_node_id if not target_class else None
                
            input_value = node_inputs[current_input]
            # Input connections are formatted as [node_id, output_index]
            if isinstance(input_value, list) and len(input_value) >= 2:
                found_node_id = input_value[0]  # Connected node_id
                
                # If we're looking for a specific node class
                if target_class:
                    if found_node_id not in prompt.original_prompt:
                        return None
                    if prompt.original_prompt[found_node_id].get("class_type") == target_class:
                        return found_node_id
                
                # If we're not looking for a specific class, update the last valid node
                if not target_class:
                    last_valid_node = found_node_id
                
                # Continue tracing through intermediate nodes
                current_node_id = found_node_id
                
                # Check if current source node exists
                if current_node_id not in prompt.original_prompt:
                    return found_node_id if not target_class else None
                    
                # Determine which input to follow next on the source node
                source_node_inputs = prompt.original_prompt[current_node_id].get("inputs", {})
                if input_name in source_node_inputs:
                    current_input = input_name
                elif "conditioning" in source_node_inputs:
                    current_input = "conditioning"
                else:
                    # If there's no suitable input to follow, return the current node
                    # if we're not looking for a specific target_class
                    return found_node_id if not target_class else None
            else:
                # We've reached a node with no further connections
                return last_valid_node if not target_class else None
            
            current_depth += 1
            
        # If we've reached max depth without finding target_class
        return last_valid_node if not target_class else None
    
    @staticmethod
    def trace_model_path(metadata, prompt, start_node_id):
        """
        Trace the model connection path upstream to find the checkpoint
        """
        if not prompt or not prompt.original_prompt:
            return None
            
        current_node_id = start_node_id
        depth = 0
        max_depth = 50
        
        while depth < max_depth:
            # Check if current node is a registered checkpoint in our metadata
            # This handles cached nodes correctly because metadata contains info for all nodes in the graph
            if current_node_id in metadata.get(MODELS, {}):
                if metadata[MODELS][current_node_id].get("type") == "checkpoint":
                    return current_node_id
            
            if current_node_id not in prompt.original_prompt:
                return None
                
            node = prompt.original_prompt[current_node_id]
            inputs = node.get("inputs", {})
            class_type = node.get("class_type", "")
            
            # Determine which input to follow next
            next_input_name = "model"
            
            # Special handling for initial node
            if depth == 0:
                if class_type == "SamplerCustomAdvanced":
                    next_input_name = "guider"
            
            # If the specific input doesn't exist, try generic 'model' 
            if next_input_name not in inputs:
                if "model" in inputs:
                    next_input_name = "model"
                elif "basic_pipe" in inputs:
                    # Handle pipe nodes like FromBasicPipe by following the pipeline
                    next_input_name = "basic_pipe"
                else:
                    # No direct model input to follow. GetNode (KJNodes) links
                    # are virtual and absent from the API prompt — resolve the
                    # variable reference back to the SetNode's MODEL source
                    # before giving up.
                    resolved_id = MetadataProcessor._resolve_model_variable_source(
                        metadata, prompt, current_node_id
                    )
                    if resolved_id is None:
                        return None
                    current_node_id = resolved_id
                    depth += 1
                    continue
            
            # Get connected node
            input_val = inputs[next_input_name]
            if isinstance(input_val, list) and len(input_val) > 0:
                current_node_id = input_val[0]
            else:
                return None
                
            depth += 1
            
        return None

    @staticmethod
    def _resolve_model_variable_source(metadata, prompt, node_id):
        """Resolve a GetNode-style virtual reference to its MODEL source node.

        SetNodeExtractor records ``model_variable`` entries (variable name →
        source node id) when a SetNode carrying a MODEL link executes, and
        GetNodeExtractor records the variable name each GetNode reads. When
        both are available, the virtual Set/Get link can be followed just like
        a real connection.
        """
        if not prompt or not getattr(prompt, "original_prompt", None):
            return None
        if node_id not in prompt.original_prompt:
            return None

        # Variable name read by this node: prefer the runtime record,
        # fall back to the prompt inputs.
        variable_name = None
        prompt_info = metadata.get(PROMPTS, {}).get(node_id)
        if isinstance(prompt_info, dict):
            variable_name = prompt_info.get("variable_name")
        if not variable_name:
            node_inputs = prompt.original_prompt[node_id].get("inputs", {})
            variable_name = _get_variable_name(node_inputs)
        if not variable_name:
            return None

        candidates = [
            info
            for info in metadata.get(MODELS, {}).values()
            if isinstance(info, dict)
            and info.get("type") == "model_variable"
            and info.get("variable_name") == variable_name
            and info.get("source_node_id")
        ]
        if not candidates:
            return None

        # KJNodes semantics: when several SetNodes share a variable name,
        # the last one to execute wins.
        execution_order = metadata.get("execution_order") or []

        def _order(info):
            try:
                return execution_order.index(info.get("node_id"))
            except ValueError:
                return -1

        best = max(candidates, key=_order)
        return best.get("source_node_id")

    @staticmethod
    def find_primary_checkpoint(metadata, downstream_id=None, primary_sampler_id=None):
        """
        Find the primary checkpoint model in the workflow
        
        Parameters:
        - metadata: The workflow metadata
        - downstream_id: Optional ID of a downstream node to help identify the specific primary sampler
        - primary_sampler_id: Optional ID of the primary sampler if already known
        """
        if not metadata.get(MODELS):
            return None
        
        # Method 1: Topology-based tracing (More accurate for complex workflows)
        # First, find the primary sampler if not provided
        if not primary_sampler_id:
            primary_sampler_id, _ = MetadataProcessor.find_primary_sampler(metadata, downstream_id)
        
        if primary_sampler_id:
            prompt = metadata.get("current_prompt")
            if prompt:
                # Trace back from the sampler to find the checkpoint
                checkpoint_id = MetadataProcessor.trace_model_path(metadata, prompt, primary_sampler_id)
                if checkpoint_id and checkpoint_id in metadata.get(MODELS, {}):
                    return metadata[MODELS][checkpoint_id].get("name")
            
        # Method 2: Fallback to the first available checkpoint (Original behavior)
        # In most simple workflows, there's only one checkpoint, so we can just take the first one
        for node_id, model_info in metadata.get(MODELS, {}).items():
            if model_info.get("type") == "checkpoint":
                logger.debug(
                    "Primary model trace failed; using the first recorded model "
                    "%s (node %s) as a fallback",
                    model_info.get("name"),
                    node_id,
                )
                return model_info.get("name")
                
        return None
    
    @staticmethod
    def match_conditioning_to_prompts(metadata, sampler_id):
        """
        Match conditioning objects from a sampler to prompts in metadata
        
        Parameters:
        - metadata: The workflow metadata
        - sampler_id: ID of the sampler node to match
        
        Returns:
        - Dictionary with 'prompt' and 'negative_prompt' if found
        """
        result = {
            "prompt": "",
            "negative_prompt": ""
        }
        
        # Check if we have stored conditioning objects for this sampler
        if sampler_id in metadata.get(PROMPTS, {}) and (
            "pos_conditioning" in metadata[PROMPTS][sampler_id] or
            "neg_conditioning" in metadata[PROMPTS][sampler_id]
        ):
            pos_conditioning = metadata[PROMPTS][sampler_id].get("pos_conditioning")
            neg_conditioning = metadata[PROMPTS][sampler_id].get("neg_conditioning")

            def extend_unique(target, values):
                for value in values:
                    if value and value not in target:
                        target.append(value)

            # Helper function to recursively find prompt texts for a conditioning object.
            # Transform nodes can map one output conditioning to multiple source conditionings.
            def find_prompt_texts_for_conditioning(
                conditioning_obj, is_positive=True, visited=None
            ):
                if conditioning_obj is None:
                    return []

                if visited is None:
                    visited = set()

                conditioning_id = id(conditioning_obj)
                if conditioning_id in visited:
                    return []
                visited.add(conditioning_id)

                prompt_texts = []

                # Try to match conditioning objects with those stored by extractors
                for prompt_node_id, prompt_data in metadata[PROMPTS].items():
                    if not isinstance(prompt_data, dict):
                        continue

                    # For CLIP text nodes with a single conditioning output.
                    if id(prompt_data.get("conditioning")) == conditioning_id:
                        text = prompt_data.get("text", "")
                        if text:
                            extend_unique(prompt_texts, [text])

                    # Generic provenance for passthrough/transform/combine nodes.
                    for source in prompt_data.get("conditioning_sources", []):
                        if id(source.get("output")) != conditioning_id:
                            continue
                        for input_conditioning in source.get("inputs", []):
                            extend_unique(
                                prompt_texts,
                                find_prompt_texts_for_conditioning(
                                    input_conditioning, is_positive, visited
                                ),
                            )

                    # For nodes with separate pos_conditioning and neg_conditioning outputs
                    # like TSC_EfficientLoader and existing ControlNet-style metadata.
                    if (
                        is_positive
                        and id(prompt_data.get("positive_encoded")) == conditioning_id
                    ):
                        if prompt_data.get("positive_text"):
                            extend_unique(prompt_texts, [prompt_data["positive_text"]])
                        else:
                            extend_unique(
                                prompt_texts,
                                find_prompt_texts_for_conditioning(
                                    prompt_data.get("orig_pos_cond"),
                                    is_positive=True,
                                    visited=visited,
                                ),
                            )

                    if (
                        not is_positive
                        and id(prompt_data.get("negative_encoded")) == conditioning_id
                    ):
                        if prompt_data.get("negative_text"):
                            extend_unique(prompt_texts, [prompt_data["negative_text"]])
                        else:
                            extend_unique(
                                prompt_texts,
                                find_prompt_texts_for_conditioning(
                                    prompt_data.get("orig_neg_cond"),
                                    is_positive=False,
                                    visited=visited,
                                ),
                            )

                return prompt_texts

            # Find prompt texts using the helper function
            result["prompt"] = ", ".join(
                find_prompt_texts_for_conditioning(pos_conditioning, is_positive=True)
            )
            result["negative_prompt"] = ", ".join(
                find_prompt_texts_for_conditioning(neg_conditioning, is_positive=False)
            )
            
        return result
    
    @staticmethod
    def _scope_to_node(metadata, node_id):
        """Drop the samplers and LoRAs that do not feed node_id.

        Keeps everything when the graph cannot be followed or no sampler feeds
        the node, and keeps nodes the prompt does not list (expanded subgraphs),
        since those cannot be placed.
        """
        upstream = set(MetadataProcessor._get_upstream_node_ids(metadata, node_id))
        sampling = metadata.get(SAMPLING, {})
        if not any(sampling[i].get(IS_SAMPLER) for i in upstream if i in sampling):
            return metadata

        graph = metadata["current_prompt"].original_prompt
        return {
            **metadata,
            **{
                category: {
                    i: info
                    for i, info in metadata.get(category, {}).items()
                    if i in upstream or i not in graph
                }
                for category in (SAMPLING, LORAS)
            },
        }

    @staticmethod
    def extract_generation_params(metadata, id=None):
        """
        Extract generation parameters from metadata using node relationships
        
        Parameters:
        - metadata: The workflow metadata
        - id: Optional ID of a downstream node to help identify the specific primary sampler
        """
        params = {
            "prompt": "",
            "negative_prompt": "",
            "seed": None,
            "steps": None,
            "cfg_scale": None,
            # "guidance": None,  # Add guidance parameter
            "sampler": None,
            "scheduler": None,
            "checkpoint": None,
            "loras": "",
            "size": None,
            "clip_skip": None,
            "additional_data": "",
        }
        
        # Get the prompt object for node relationship tracing
        prompt = metadata.get("current_prompt")

        # ---- User marks: override heuristic inference with user-assigned hints ----
        user_marks = MetadataProcessor._get_user_marks(metadata)

        # Find the primary KSampler node (user mark takes priority)
        primary_sampler_id = None
        primary_sampler = None
        if _MARK_PRIMARY_SAMPLER in user_marks:
            marked_id = user_marks[_MARK_PRIMARY_SAMPLER]
            sampler_data = metadata.get(SAMPLING, {}).get(marked_id)
            if sampler_data and sampler_data.get(IS_SAMPLER):
                primary_sampler_id = marked_id
                primary_sampler = sampler_data
            else:
                logger.warning(
                    "User-marked primary sampler %s has no runtime metadata, "
                    "falling back to heuristic",
                    marked_id,
                )

        # Parallel branches: only what feeds this save node describes its image.
        # A user-marked sampler outside of that keeps the whole workflow in view.
        scoped = MetadataProcessor._scope_to_node(metadata, id)
        if primary_sampler is None or primary_sampler_id in scoped[SAMPLING]:
            metadata = scoped

        if primary_sampler is None:
            primary_sampler_id, primary_sampler = MetadataProcessor.find_primary_sampler(metadata, id)

        # Resolve checkpoint / model (user mark takes priority)
        if _MARK_PRIMARY_MODEL in user_marks:
            marked_id = user_marks[_MARK_PRIMARY_MODEL]
            if marked_id in metadata.get(MODELS, {}):
                params["checkpoint"] = metadata[MODELS][marked_id].get("name")
            else:
                extra_data = metadata.get("extra_data")
                extra_pnginfo = extra_data.get("extra_pnginfo", {}) if extra_data and isinstance(extra_data, dict) else {}
                workflow = extra_pnginfo.get("workflow", {}) if isinstance(extra_pnginfo, dict) else {}
                node_type = "unknown"
                for n in workflow.get("nodes", []):
                    if str(n.get("id", "")) == marked_id:
                        node_type = n.get("type", "unknown")
                        break
                logger.warning(
                    "User-marked primary model %s (type=%s, registered=%s) has no runtime metadata, "
                    "falling back to heuristic",
                    marked_id, node_type, node_type in NODE_EXTRACTORS,
                )
        if params["checkpoint"] is None:
            checkpoint = MetadataProcessor.find_primary_checkpoint(metadata, id, primary_sampler_id)
            if checkpoint:
                params["checkpoint"] = checkpoint
        
        # Check if guidance parameter exists in any sampling node
        for node_id, sampler_info in metadata.get(SAMPLING, {}).items():
            parameters = sampler_info.get("parameters", {})
            if "guidance" in parameters and parameters["guidance"] is not None:
                params["guidance"] = parameters["guidance"]
                break
        
        if primary_sampler:
            # Extract sampling parameters
            sampling_params = primary_sampler.get("parameters", {})
            # Handle both seed and noise_seed
            params["seed"] = sampling_params.get("seed") if sampling_params.get("seed") is not None else sampling_params.get("noise_seed")
            params["steps"] = sampling_params.get("steps")
            params["cfg_scale"] = sampling_params.get("cfg")
            params["sampler"] = sampling_params.get("sampler_name")
            params["scheduler"] = sampling_params.get("scheduler")
            
            if prompt and primary_sampler_id:
                # Check if this is a SamplerCustomAdvanced node
                is_custom_advanced = False
                if prompt.original_prompt and primary_sampler_id in prompt.original_prompt:
                    is_custom_advanced = prompt.original_prompt[primary_sampler_id].get("class_type") == "SamplerCustomAdvanced"
                
                if is_custom_advanced:
                    # For SamplerCustomAdvanced, use the new handler method
                    MetadataProcessor.handle_custom_advanced_sampler(metadata, prompt, primary_sampler_id, params)
                
                else:
                    # For standard samplers, match conditioning objects to prompts
                    prompt_results = MetadataProcessor.match_conditioning_to_prompts(metadata, primary_sampler_id)
                    params["prompt"] = prompt_results["prompt"]
                    params["negative_prompt"] = prompt_results["negative_prompt"]

                    # If prompts were still not found, fall back to tracing connections
                    if not params["prompt"]:
                        # Original tracing for standard samplers
                        # Trace positive prompt - look specifically for CLIPTextEncode
                        positive_node_id = MetadataProcessor.trace_node_input(prompt, primary_sampler_id, "positive", max_depth=10)
                        if positive_node_id and positive_node_id in metadata.get(PROMPTS, {}):
                            params["prompt"] = metadata[PROMPTS][positive_node_id].get("text", "")
                        else:
                            # If CLIPTextEncode is not found, try to find CLIPTextEncodeFlux
                            positive_flux_node_id = MetadataProcessor.trace_node_input(prompt, primary_sampler_id, "positive", "CLIPTextEncodeFlux", max_depth=10)
                            if positive_flux_node_id and positive_flux_node_id in metadata.get(PROMPTS, {}):
                                params["prompt"] = metadata[PROMPTS][positive_flux_node_id].get("text", "")
                        
                        # Trace negative prompt - look specifically for CLIPTextEncode
                        negative_node_id = MetadataProcessor.trace_node_input(prompt, primary_sampler_id, "negative", max_depth=10)
                        if negative_node_id and negative_node_id in metadata.get(PROMPTS, {}):
                            params["negative_prompt"] = metadata[PROMPTS][negative_node_id].get("text", "")
                    
                    # For SamplerCustom, handle any additional parameters
                    MetadataProcessor.handle_custom_advanced_sampler(metadata, prompt, primary_sampler_id, params)

            # ConditioningZeroOut on the positive means "no negative"; the text
            # traced through it is the positive prompt, not a negative one.
            if params["negative_prompt"] == params["prompt"]:
                source_id = MetadataProcessor.trace_node_input(prompt, primary_sampler_id, "guider")
                if MetadataProcessor.trace_node_input(prompt, source_id, "negative", "ConditioningZeroOut"):
                    params["negative_prompt"] = ""

            # ---- User marks: override prompts with explicitly tagged nodes ----
            prompts_data = metadata.get(PROMPTS, {})
            if _MARK_POSITIVE_PROMPT in user_marks:
                pos_id = user_marks[_MARK_POSITIVE_PROMPT]
                if pos_id in prompts_data:
                    prompt_text = prompts_data[pos_id].get("text") or prompts_data[pos_id].get("positive_text")
                    if prompt_text:
                        params["prompt"] = prompt_text
            if _MARK_NEGATIVE_PROMPT in user_marks:
                neg_id = user_marks[_MARK_NEGATIVE_PROMPT]
                if neg_id in prompts_data:
                    prompt_text = prompts_data[neg_id].get("text") or prompts_data[neg_id].get("negative_text")
                    if prompt_text:
                        params["negative_prompt"] = prompt_text

            # Size extraction is same for all sampler types
            # Check if the sampler itself has size information (from latent_image)
            if primary_sampler_id in metadata.get(SIZE, {}):
                width = metadata[SIZE][primary_sampler_id].get("width")
                height = metadata[SIZE][primary_sampler_id].get("height")
                if width and height:
                    params["size"] = f"{width}x{height}"
        
        # Extract LoRAs using the standardized format
        lora_parts = []
        for node_id, lora_info in metadata.get(LORAS, {}).items():
            # Access the lora_list from the standardized format
            lora_list = lora_info.get("lora_list", [])
            for lora in lora_list:
                name = lora.get("name", "unknown")
                strength = lora.get("strength", 1.0)
                lora_parts.append(f"<lora:{name}:{strength}>")
        
        params["loras"] = " ".join(lora_parts)
        
        # Extract clip_skip from any SAMPLING node that provides it
        for sampler_info in metadata.get(SAMPLING, {}).values():
            clip_skip = sampler_info.get("parameters", {}).get("clip_skip")
            if clip_skip is not None:
                params["clip_skip"] = clip_skip
                break
        if params["clip_skip"] is None:
            params["clip_skip"] = "1"

        params.update(
            MetadataProcessor._extract_model_settings(metadata, id, primary_sampler_id)
        )
        denoise = params.get("denoise")
        if denoise is None and primary_sampler:
            denoise = primary_sampler.get("parameters", {}).get("denoise")
        # 1 is a full generation, which has no denoising strength to report
        if isinstance(denoise, (int, float)) and 0 < denoise < 1:
            params["denoising_strength"] = denoise

        # ---- Apply manual metadata overwrites ----
        # Overwrite nodes whose METADATA output is wired into a Save Image node
        # are scoped to that connection and applied by the save node itself;
        # they must not leak into the global merge below (which is the legacy
        # behavior for unwired overwrite nodes).
        wired_overwrite_ids = MetadataProcessor._get_wired_overwrite_node_ids(metadata)
        for node_id, overwrite_info in metadata.get(OVERWRITE, {}).items():
            if node_id in wired_overwrite_ids:
                continue
            MetadataProcessor.apply_overwrite_params(
                params, overwrite_info.get("parameters", {})
            )

        # Bridge: the overwrite node exposes the field as "model" (more accurate),
        # but the internal pipeline key remains "checkpoint" for backward compatibility
        # with A1111 metadata format and downstream consumers.
        if params.get("model"):
            params["checkpoint"] = params["model"]
            del params["model"]

        return params

    @staticmethod
    def _extract_model_settings(metadata, id, primary_sampler_id):
        """Read the VAE, text encoder, weight dtype and shift from the prompt graph.

        Returns only the settings the workflow contains.
        """
        prompt = metadata.get("current_prompt")
        graph = getattr(prompt, "original_prompt", None) or {}

        def upstream_inputs(node_id):
            return [
                (graph[i].get("class_type", ""), graph[i].get("inputs", {}))
                for i in MetadataProcessor._get_upstream_node_ids(metadata, node_id)
            ]

        def loader_names(node_id, link, fields):
            """Names on the nearest loader behind the nearest link input."""
            for _, inputs in upstream_inputs(node_id):
                if isinstance(inputs.get(link), list):
                    for _, loader in upstream_inputs(str(inputs[link][0])):
                        names = [loader[f] for f in fields if isinstance(loader.get(f), str)]
                        if names:
                            return names
                    break
            return []

        settings = {}
        vae = loader_names(id, "vae", ("vae_name",))
        if vae:
            settings["vae"] = vae[0]
        encoders = loader_names(
            primary_sampler_id,
            "clip",
            ("clip_name", "clip_name1", "clip_name2", "clip_name3", "clip_name4"),
        )
        if encoders:
            settings["text_encoder"] = " + ".join(
                os.path.splitext(os.path.basename(name))[0] for name in encoders
            )
        for class_type, inputs in upstream_inputs(primary_sampler_id):
            dtype, shift = inputs.get("weight_dtype"), inputs.get("shift")
            if isinstance(dtype, str) and dtype != "default":
                settings.setdefault("weight_dtype", dtype)
            if class_type.startswith("ModelSampling") and isinstance(shift, (int, float)):
                settings.setdefault("shift", shift)
        return settings

    @staticmethod
    def apply_overwrite_params(params, overwrite_params):
        """Merge overwrite-node parameters over extracted params.

        clip_skip accepts any value (the sentinel -25 is already filtered
        upstream) because the falsy check would treat a wired 0 as "not set";
        every other field only overwrites when truthy.
        """
        for key, value in overwrite_params.items():
            if key == "clip_skip":
                params[key] = value
            elif value:
                params[key] = value

        # Bridge: the overwrite node exposes the field as "model" (more
        # accurate), but the internal pipeline key remains "checkpoint" for
        # backward compatibility with A1111 metadata format and downstream
        # consumers.
        if params.get("model"):
            params["checkpoint"] = params["model"]
            del params["model"]

        return params

    @staticmethod
    def _get_wired_overwrite_node_ids(metadata):
        """Return IDs of overwrite nodes whose METADATA output is wired into a
        Save Image or Save Video (LoraManager) node in the current prompt graph."""
        overwrite = metadata.get(OVERWRITE, {})
        if not overwrite:
            return set()

        prompt = metadata.get("current_prompt")
        original_prompt = getattr(prompt, "original_prompt", None) if prompt else None
        if not original_prompt:
            return set()

        wired_ids = set()
        for node_data in original_prompt.values():
            if not isinstance(node_data, dict):
                continue
            class_type = node_data.get("class_type", "")
            if class_type not in (
                "Save Image (LoraManager)",
                "SaveImageLM",
                "Save Video (LoraManager)",
            ):
                continue
            for input_value in node_data.get("inputs", {}).values():
                # Input connections are formatted as [node_id, output_index]
                if (
                    isinstance(input_value, list)
                    and len(input_value) >= 2
                    and str(input_value[0]) in overwrite
                ):
                    wired_ids.add(str(input_value[0]))
        return wired_ids
    
    @staticmethod
    def to_dict(metadata, id=None):
        """
        Convert extracted metadata to the ComfyUI output.json format
        
        Parameters:
        - metadata: The workflow metadata
        - id: Optional ID of a downstream node to help identify the specific primary sampler
        """              
        if standalone_mode:
            # Return empty dictionary in standalone mode
            return {}
        
        params = MetadataProcessor.extract_generation_params(metadata, id)
        
        # Convert all values to strings to match output.json format
        for key in params:
            if params[key] is not None:
                params[key] = str(params[key])
        
        return params
    
    @staticmethod
    def to_json(metadata, id=None):
        """Convert metadata to JSON string"""
        params = MetadataProcessor.to_dict(metadata, id)
        return json.dumps(params, indent=4)
    
    @staticmethod
    def handle_custom_advanced_sampler(metadata, prompt, primary_sampler_id, params):
        """
        Handle parameter extraction for SamplerCustomAdvanced nodes
        
        Parameters:
        - metadata: The workflow metadata
        - prompt: The prompt object containing node connections
        - primary_sampler_id: ID of the SamplerCustomAdvanced node
        - params: Parameters dictionary to update
        """
        if not prompt.original_prompt or primary_sampler_id not in prompt.original_prompt:
            return
            
        sampler_inputs = prompt.original_prompt[primary_sampler_id].get("inputs", {})
        
        # 1. Trace sigmas input to find BasicScheduler (only if sigmas input exists)
        if "sigmas" in sampler_inputs:
            scheduler_node_id = MetadataProcessor.trace_node_input(prompt, primary_sampler_id, "sigmas", None, max_depth=5)
            if scheduler_node_id and scheduler_node_id in metadata.get(SAMPLING, {}):
                scheduler_params = metadata[SAMPLING][scheduler_node_id].get("parameters", {})
                params["steps"] = scheduler_params.get("steps")
                params["scheduler"] = scheduler_params.get("scheduler")
                params["denoise"] = scheduler_params.get("denoise")
        
        # 2. Trace sampler input to find KSamplerSelect (only if sampler input exists)
        if "sampler" in sampler_inputs:
            sampler_node_id = MetadataProcessor.trace_node_input(prompt, primary_sampler_id, "sampler", "KSamplerSelect", max_depth=5)
            if sampler_node_id and sampler_node_id in metadata.get(SAMPLING, {}):
                sampler_params = metadata[SAMPLING][sampler_node_id].get("parameters", {})
                params["sampler"] = sampler_params.get("sampler_name")
        
        # 3. Trace guider input for CFGGuider and CLIPTextEncode
        if "guider" in sampler_inputs:
            guider_node_id = MetadataProcessor.trace_node_input(prompt, primary_sampler_id, "guider", max_depth=5)
            if guider_node_id and guider_node_id in prompt.original_prompt:
                # Check if the guider node is a CFGGuider
                if prompt.original_prompt[guider_node_id].get("class_type") == "CFGGuider":
                    # Extract cfg value from the CFGGuider
                    if guider_node_id in metadata.get(SAMPLING, {}):
                        cfg_params = metadata[SAMPLING][guider_node_id].get("parameters", {})
                        params["cfg_scale"] = cfg_params.get("cfg")
                    
                    # Find CLIPTextEncode for positive prompt
                    positive_node_id = MetadataProcessor.trace_node_input(prompt, guider_node_id, "positive", "CLIPTextEncode", max_depth=10)
                    if positive_node_id and positive_node_id in metadata.get(PROMPTS, {}):
                        params["prompt"] = metadata[PROMPTS][positive_node_id].get("text", "")
                    
                    # Find CLIPTextEncode for negative prompt
                    negative_node_id = MetadataProcessor.trace_node_input(prompt, guider_node_id, "negative", "CLIPTextEncode", max_depth=10)
                    if negative_node_id and negative_node_id in metadata.get(PROMPTS, {}):
                        params["negative_prompt"] = metadata[PROMPTS][negative_node_id].get("text", "")
                else:
                    # Generic guider nodes often expose separate positive/negative inputs.
                    positive_node_id = MetadataProcessor.trace_node_input(prompt, guider_node_id, "positive", max_depth=10)
                    if not positive_node_id:
                        positive_node_id = MetadataProcessor.trace_node_input(prompt, guider_node_id, "conditioning", max_depth=10)
                    if positive_node_id and positive_node_id in metadata.get(PROMPTS, {}):
                        params["prompt"] = metadata[PROMPTS][positive_node_id].get("text", "")

                    # Single-conditioning guiders (BasicGuider) have no negative.
                    negative_node_id = None
                    if "negative" in prompt.original_prompt[guider_node_id].get("inputs", {}):
                        negative_node_id = MetadataProcessor.trace_node_input(prompt, guider_node_id, "negative", max_depth=10)
                    if negative_node_id and negative_node_id in metadata.get(PROMPTS, {}):
                        params["negative_prompt"] = metadata[PROMPTS][negative_node_id].get("text", "")
