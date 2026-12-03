"""Tests for the prompt comment helpers shared by the prompt nodes."""

from py.utils.prompt_text import is_comment_line, strip_prompt_comments


class TestIsCommentLine:
    def test_marker_at_line_start(self):
        assert is_comment_line("//Lighting")

    def test_leading_whitespace(self):
        assert is_comment_line("   \t// Lighting")

    def test_bare_marker(self):
        assert is_comment_line("//")

    def test_inline_marker_is_not_a_comment_line(self):
        assert not is_comment_line("Soft dim daylight // key light")

    def test_single_slash_is_not_a_comment_line(self):
        assert not is_comment_line("/wildcard characters/fantasy")

    def test_plain_text_is_not_a_comment_line(self):
        assert not is_comment_line("Standing")


class TestStripPromptComments:
    def test_text_without_comments_is_returned_unchanged(self):
        text = "  a woman, city  \nsecond line\n\nthird\n"
        assert strip_prompt_comments(text) == text

    def test_inline_marker_is_kept_as_prompt_text(self):
        # Prompts can legitimately contain `//` (URLs, syntax-like text); only
        # a whole-line marker is a comment.
        text = "a sign reading http://example.com // keep me"
        assert strip_prompt_comments(text) == text

    def test_whole_line_comments_are_removed(self):
        text = "//Lighting\nSoft dim daylight\n\n//Pose\nStanding"
        assert strip_prompt_comments(text) == "Soft dim daylight\n\nStanding"

    def test_indented_comment_lines_are_removed(self):
        assert strip_prompt_comments("subject\n \t// note\ncity") == "subject\ncity"

    def test_comment_only_text_becomes_empty(self):
        assert strip_prompt_comments("//a\n  //b") == ""

    def test_blank_runs_left_by_removed_comments_are_collapsed(self):
        assert strip_prompt_comments("a\n\n//b\n\n\nc") == "a\n\nc"

    def test_windows_line_endings(self):
        assert strip_prompt_comments("a\r\n//b\r\nc") == "a\nc"

    def test_non_string_is_passed_through(self):
        assert strip_prompt_comments(None) is None
