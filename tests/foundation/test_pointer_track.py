"""The pointer track format (docs/36) matches its schema and its example."""
import json
from pathlib import Path
import unittest

from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[2]


class PointerTrackSchemaTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        schema = json.loads((ROOT / 'docs/schemas/pointer_track.schema.json').read_text(encoding='utf8'))
        Draft202012Validator.check_schema(schema)
        cls.validator = Draft202012Validator(schema)
        cls.lines = [json.loads(line) for line in
                     (ROOT / 'docs/examples/pointer_track.example.jsonl').read_text(encoding='utf8').splitlines()]

    def test_every_example_line_is_valid(self):
        self.assertGreater(len(self.lines), 2)
        for line in self.lines:
            self.validator.validate(line)
        self.assertIn('schema_version', self.lines[0])
        self.assertTrue(all('t' in line for line in self.lines[1:]))
        times = [line['t'] for line in self.lines[1:]]
        self.assertEqual(times, sorted(times))

    def test_rejects_bad_lines(self):
        header = self.lines[0]
        for wrong in [
            dict(header, schema_version='2.0'), dict(header, width=0), dict(header, origin='wall_clock'),
            dict(header, extra=1), {'t': -1, 'x': 1, 'y': 1}, {'t': 1, 'x': 1}, {'t': 1.5, 'x': 1, 'y': 1},
            {'t': 1, 'x': 1, 'y': 1, 'outside': False}, {'t': 1, 'x': 1, 'y': 1, 'click': True},
        ]:
            self.assertFalse(self.validator.is_valid(wrong), repr(wrong))

    def test_extras_note_accepts_the_pointer_entry(self):
        schema = json.loads((ROOT / 'docs/schemas/recording_extras.schema.json').read_text(encoding='utf8'))
        validator = Draft202012Validator(schema)
        note = {'schema_version': '1.0', 'media_id': '3f0c1d2e-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
                'markers': [], 'stems': None,
                'pointer': {'file': 'pointer.jsonl', 'sha256': 'a' * 64, 'size_bytes': 100,
                            'samples': 5, 'width': 1920, 'height': 1080}}
        validator.validate(note)
        self.assertFalse(validator.is_valid(dict(note, pointer=dict(note['pointer'], file='../x'))))


if __name__ == '__main__':
    unittest.main()
