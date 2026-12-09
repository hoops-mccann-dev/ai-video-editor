"""The recording extras note (markers and separate sound files) matches its schema."""
import json
from pathlib import Path
import unittest

from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[2]
MEDIA_ID = '3f0c1d2e-5a6b-4c7d-8e9f-0a1b2c3d4e5f'
DIGEST = 'a' * 64


class RecordingExtrasSchemaTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        schema = json.loads((ROOT / 'docs/schemas/recording_extras.schema.json').read_text(encoding='utf8'))
        Draft202012Validator.check_schema(schema)
        cls.validator = Draft202012Validator(schema)

    def record(self):
        return {
            'schema_version': '1.0', 'media_id': MEDIA_ID,
            'markers': [{'time_us': 1_200_000, 'note': 'Mistake'}, {'time_us': 5_000_000, 'note': None}],
            'stems': {
                'sample_rate': 48000, 'duration_us': 9_000_000,
                'microphone': {'file': 'microphone.mka', 'sha256': DIGEST, 'size_bytes': 864_000},
                'computer_sound': {'file': 'computer-sound.mka', 'sha256': DIGEST, 'size_bytes': 1_728_000},
            },
        }

    def test_with_and_without_separate_sounds(self):
        self.validator.validate(self.record())
        self.validator.validate(dict(self.record(), stems=None, markers=[]))

    def test_rejects_paths_odd_files_and_bad_markers(self):
        for wrong in [
            dict(self.record(), media_id='take-1'),
            dict(self.record(), extra=1),
            dict(self.record(), markers=[{'time_us': -1, 'note': None}]),
            dict(self.record(), markers=[{'time_us': 1, 'note': ' '}]),
            dict(self.record(), markers=[{'time_us': 1, 'note': 'x' * 201}]),
            dict(self.record(), markers=[{'time_us': 1, 'note': None}] * 201),
            dict(self.record(), stems=dict(self.record()['stems'], sample_rate=44100)),
            dict(self.record(), stems=dict(self.record()['stems'], microphone={'file': '../x.mka', 'sha256': DIGEST, 'size_bytes': 1})),
            dict(self.record(), stems=dict(self.record()['stems'], computer_sound={'file': 'computer-sound.mka', 'sha256': 'abc', 'size_bytes': 1})),
        ]:
            self.assertFalse(self.validator.is_valid(wrong), repr(wrong)[:200])


if __name__ == '__main__':
    unittest.main()
