"""Public IPC contract regression tests; no Electron launch or private media."""
from copy import deepcopy
import json
from pathlib import Path
import unittest

from jsonschema import Draft202012Validator
from referencing import Registry, Resource

ROOT = Path(__file__).resolve().parents[2]


class DesktopIpcContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.schema = json.loads((ROOT / 'docs/schemas/desktop_ipc.schema.json').read_text(encoding='utf8'))
        Draft202012Validator.check_schema(cls.schema)
        registry = Registry()
        for schema_path in (ROOT / 'docs/schemas').glob('*.json'):
            schema_value = json.loads(schema_path.read_text(encoding='utf8'))
            resource = Resource.from_contents(schema_value)
            registry = registry.with_resource(schema_path.resolve().as_uri(), resource)
            schema_id = schema_value.get('$id')
            if isinstance(schema_id, str):
                registry = registry.with_resource(schema_id, resource)
        cls.validator = Draft202012Validator(cls.schema, registry=registry)
        cls.frame = json.loads((ROOT / 'docs/examples/desktop_ipc.example.json').read_text(encoding='utf8'))
        cls.summary = json.loads((ROOT / 'docs/examples/media_library.example.json').read_text(encoding='utf8'))['summary']

    def valid(self, value):
        self.validator.validate(value)

    def invalid(self, value):
        self.assertFalse(self.validator.is_valid(value), repr(value)[:400])

    def test_each_channel_success_and_error(self):
        self.valid(self.frame)
        for channel, values in [('list', [[], [self.summary]]), ('import', [None, self.summary]), ('cancel', [None])]:
            for value in values:
                self.valid({'channel': 'library:' + channel, 'response': {'ok': True, 'value': value}})
        for channel in ['list', 'import', 'cancel', 'frame']:
            exchange = {'channel': 'library:' + channel, 'response': {'ok': False, 'message': 'Try another file.'}}
            if channel == 'frame':
                exchange['payload'] = self.frame['payload']
            self.valid(exchange)

    def test_thumbnail_is_small_and_requested_by_id_only(self):
        payload = {'id': self.frame['payload']['id']}
        picture = {'width': 2, 'height': 2, 'rgbaBase64': 'AAAAAAAAAAAAAAAAAAAAAA=='}
        self.valid({'channel': 'library:thumbnail', 'payload': payload, 'response': {'ok': True, 'value': picture}})
        self.valid({'channel': 'library:thumbnail', 'payload': payload, 'response': {'ok': False, 'message': 'No picture.'}})
        for wrong in [{}, {'id': '../x'}, dict(payload, timeUs=0), dict(payload, path='/private/video.mkv')]:
            self.invalid({'channel': 'library:thumbnail', 'payload': wrong, 'response': {'ok': True, 'value': picture}})
        for size in [{'width': 321}, {'height': 1281}]:
            self.invalid({'channel': 'library:thumbnail', 'payload': payload, 'response': {'ok': True, 'value': dict(picture, **size)}})

    def test_caption_settings_hold_only_style_choices(self):
        request = {'schema_version': '1.0', 'project_id': 'project-1'}
        settings = {'enabled': True, 'style': 'highlight', 'size': 'large', 'position': 'top', 'burnIn': True}
        self.valid({'channel': 'captions:get', 'payload': request, 'response': {'ok': True, 'value': settings}})
        self.valid({'channel': 'captions:set', 'payload': dict(request, settings=settings), 'response': {'ok': True, 'value': settings}})
        for wrong in [dict(settings, style='karaoke'), dict(settings, cues=[]), dict(settings, enabled='yes')]:
            self.invalid({'channel': 'captions:set', 'payload': dict(request, settings=wrong), 'response': {'ok': True, 'value': settings}})
        self.invalid({'channel': 'captions:get', 'payload': dict(request, path='/x.srt'), 'response': {'ok': True, 'value': settings}})

    def test_short_clips_are_path_free_with_fixed_messages(self):
        request = {'schema_version': '1.0', 'project_id': 'project-1'}
        clip = {'id': 'clip-1000000-31000000', 'title': 'Why do demos feel slow?', 'startUs': 1000000, 'endUs': 31000000,
                'score': 0.82, 'reasons': ['Opens with a question'], 'excerpt': 'Why do demos feel slow? Because...', 'origin': 'rules'}
        job = {'status': 'completed', 'clipId': clip['id'], 'fraction': None, 'fileName': 'Why do demos feel slow.mp4', 'message': None, 'batch': None}
        saved = {'id': 'export-6f1c2d3e-aaaa', 'title': 'Why do demos feel slow?', 'fileName': 'Why do demos feel slow.mp4',
                 'format': 'vertical', 'speed': 2, 'durationUs': 15000000, 'createdAt': '2026-10-25T12:00:00.000Z', 'exists': True}
        view = {'status': 'ready', 'candidates': [clip], 'job': job, 'message': None, 'library': [saved],
                'pick': {'running': False, 'message': None}}
        for channel in ['get', 'find', 'cancel', 'pick']:
            self.valid({'channel': 'shorts:' + channel, 'payload': request, 'response': {'ok': True, 'value': view}})
        self.valid({'channel': 'shorts:discard', 'payload': dict(request, clip_id=clip['id']), 'response': {'ok': True, 'value': view}})
        export = dict(request, clip_id=clip['id'], format='vertical', framing='fill', position=0.3, captions=True, title=True, speed=2)
        self.valid({'channel': 'shorts:export', 'payload': export, 'response': {'ok': False, 'message': 'A clip is already exporting.'}})
        for wrong in [dict(export, format='9:16'), dict(export, position=2), dict(export, clip_id='../x'), dict(export, path='/tmp/x.mp4'),
                      dict(export, speed=3), dict(export, speed=1.5), dict(export, title='yes')]:
            self.invalid({'channel': 'shorts:export', 'payload': wrong, 'response': {'ok': True, 'value': view}})
        export_all = {key: value for key, value in export.items() if key != 'clip_id'}
        self.valid({'channel': 'shorts:export-all', 'payload': export_all, 'response': {'ok': True, 'value': view}})
        for wrong in [dict(export_all, folder='/tmp'), dict(export_all, speed=4), dict(export, clip_id=clip['id'])]:
            self.invalid({'channel': 'shorts:export-all', 'payload': wrong, 'response': {'ok': True, 'value': view}})
        # The clips the user chose in Clips (ADR 0031): a short list of clip ids.
        self.valid({'channel': 'shorts:export-all', 'payload': dict(export_all, clip_ids=[clip['id']]), 'response': {'ok': True, 'value': view}})
        for wrong in [dict(export_all, clip_ids=[]), dict(export_all, clip_ids=['../x']), dict(export_all, clip_ids=[clip['id'], clip['id']]),
                      dict(export_all, clip_ids=clip['id'])]:
            self.invalid({'channel': 'shorts:export-all', 'payload': wrong, 'response': {'ok': True, 'value': view}})
        saved_request = dict(request, export_id=saved['id'])
        for channel in ['reveal', 'forget']:
            self.valid({'channel': 'shorts:' + channel, 'payload': saved_request, 'response': {'ok': True, 'value': view}})
            for wrong in [dict(saved_request, export_id='../x'), dict(saved_request, path='/tmp/x.mp4'), request]:
                self.invalid({'channel': 'shorts:' + channel, 'payload': wrong, 'response': {'ok': True, 'value': view}})
        batch = dict(view, job=dict(job, status='running', fraction=0.4, batch={'index': 1, 'total': 3}))
        self.valid({'channel': 'shorts:get', 'payload': request, 'response': {'ok': True, 'value': batch}})
        picking = dict(view, pick={'running': True, 'message': None}, candidates=[dict(clip, origin='ai')])
        self.valid({'channel': 'shorts:get', 'payload': request, 'response': {'ok': True, 'value': picking}})
        self.valid({'channel': 'shorts:get', 'payload': request,
                    'response': {'ok': True, 'value': dict(view, pick={'running': False, 'message': 'Claude did not choose any clips. Try again.'})}})
        for bad in [dict(view, job=dict(job, fileName='/home/user/x.mp4')), dict(view, message='ffmpeg failed'),
                    dict(view, candidates=[dict(clip, path='/x')]), dict(view, candidates=[dict(clip, origin='model')]),
                    dict(view, library=[dict(saved, path='/home/user/x.mp4')]), dict(view, library=[dict(saved, fileName='/x/y.mp4')]),
                    dict(view, pick={'running': False, 'message': 'the model said hello'}),
                    dict(view, job=dict(job, batch={'index': 3, 'total': 0}))]:
            self.invalid({'channel': 'shorts:get', 'payload': request, 'response': {'ok': True, 'value': bad}})

    def test_strip_pictures_are_small_cosmetic_and_bound_to_the_head(self):
        head = {'projectId': '8a9c7a44-5e4f-4c5e-9d2e-5c1f0b2a7e11', 'draftId': 'draft-1',
                'baseRevisionId': '1b2c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8', 'expectedSequence': 3,
                'expectedTimelineSha256': 'a' * 64}
        request = dict(head, timesUs=[100000, 400000])
        ready = {'status': 'ready', 'projectId': head['projectId'], 'draftId': head['draftId'],
                 'baseRevisionId': head['baseRevisionId'], 'draftSequence': 3, 'timelineSha256': 'a' * 64,
                 'frames': [{'timelineTimeUs': 100000, 'frame': {'width': 2, 'height': 2, 'rgbaBase64': 'AAAAAAAAAAAAAAAAAAAAAA=='}},
                            {'timelineTimeUs': 400000, 'frame': None}]}
        self.valid({'channel': 'projects:strip', 'payload': request, 'response': {'ok': True, 'value': ready}})
        self.valid({'channel': 'projects:strip', 'payload': request, 'response': {'ok': False, 'message': 'Try again.'}})
        for wrong in [dict(request, timesUs=[]), dict(request, timesUs=[-1]), dict(request, timesUs=list(range(33))),
                      dict(request, path='/tmp/x'), {key: value for key, value in request.items() if key != 'timesUs'}]:
            self.invalid({'channel': 'projects:strip', 'payload': wrong, 'response': {'ok': True, 'value': ready}})
        for bad in [dict(ready, frames=[{'timelineTimeUs': 0, 'frame': {'width': 2, 'height': 2, 'rgbaBase64': 'AAAA', 'path': '/x'}}]),
                    dict(ready, frames=[{'timelineTimeUs': 0}]), dict(ready, source='/video.mkv')]:
            self.invalid({'channel': 'projects:strip', 'payload': request, 'response': {'ok': True, 'value': bad}})

    def test_audio_settings_are_two_choices(self):
        request = {'schema_version': '1.0', 'project_id': 'project-1'}
        settings = {'normalize': True, 'denoise': False}
        self.valid({'channel': 'audio:get', 'payload': request, 'response': {'ok': True, 'value': settings}})
        self.valid({'channel': 'audio:set', 'payload': dict(request, settings=settings), 'response': {'ok': True, 'value': settings}})
        for wrong in [dict(settings, gainDb=6), {'normalize': 'yes', 'denoise': False}, {'normalize': True}]:
            self.invalid({'channel': 'audio:set', 'payload': dict(request, settings=wrong), 'response': {'ok': True, 'value': settings}})

    def test_playback_view_is_path_free(self):
        request = {'schema_version': '1.0', 'project_id': 'project-1'}
        for value in [{'status': 'ready', 'progress': None, 'message': None},
                      {'status': 'preparing', 'progress': 0.4, 'message': None},
                      {'status': 'failed', 'progress': None, 'message': 'Playback could not be prepared for this video. Frame preview and export still work.'}]:
            self.valid({'channel': 'playback:get', 'payload': request, 'response': {'ok': True, 'value': value}})
        for wrong in [{'status': 'ready', 'progress': 1, 'message': None},
                      {'status': 'preparing', 'progress': 1.5, 'message': None},
                      {'status': 'failed', 'progress': None, 'message': 'ffmpeg: libx264 missing'},
                      {'status': 'ready', 'progress': None, 'message': None, 'path': '/home/user/proxy.mp4'}]:
            self.invalid({'channel': 'playback:get', 'payload': request, 'response': {'ok': True, 'value': wrong}})
        self.invalid({'channel': 'playback:get', 'payload': {'project_id': 'project-1'}, 'response': {'ok': False, 'message': 'x'}})

    def test_recording_channels_use_opaque_ids_and_fixed_messages(self):
        devices = {'displays': [{'id': 'display-1', 'label': 'Built-in display', 'width': 2560, 'height': 1600, 'primary': True}],
                   'microphones': [{'id': 'pulse-1', 'label': 'USB microphone'}],
                   'cameras': [{'id': 'dshow-video-1', 'label': 'Webcam'}], 'desktop_audio': True, 'message': None,
                   'windows': [{'id': 'window-1a2b3c', 'label': 'Game', 'width': 1920, 'height': 1080}],
                   'hardware_codecs': ['h264', 'hevc']}
        self.valid({'channel': 'recording:devices', 'response': {'ok': True, 'value': devices}})
        for wrong in [dict(devices, displays=[dict(devices['displays'][0], x=0)]),
                      dict(devices, microphones=[{'id': 'pulse-1', 'label': 'Mic', 'device': 'alsa_input.usb'}]),
                      dict(devices, cameras=[{'id': 'dshow-video-1', 'label': 'Cam', 'device': 'video=Cam'}]),
                      dict(devices, desktop_audio='yes'),
                      dict(devices, windows=[dict(devices['windows'][0], hwnd='0x1a2b3c')]),
                      dict(devices, windows=[dict(devices['windows'][0], id='0x1a2b3c;calc')]),
                      dict(devices, hardware_codecs=['av1']),
                      dict(devices, hardware_codecs=['h264', 'h264']),
                      {key: value for key, value in devices.items() if key != 'hardware_codecs'},
                      dict(devices, message='ffmpeg: x11grab failed')]:
            self.invalid({'channel': 'recording:devices', 'response': {'ok': True, 'value': wrong}})
        self.invalid({'channel': 'recording:devices', 'payload': {}, 'response': {'ok': True, 'value': devices}})
        recording = {'status': 'recording', 'elapsedUs': 1000000, 'missedFrames': 0, 'media': None, 'message': None}
        finished = dict(recording, status='finished', media=self.summary)
        for channel in ['get', 'pause', 'resume', 'stop', 'cancel']:
            self.valid({'channel': 'recording:' + channel, 'response': {'ok': True, 'value': recording}})
        self.valid({'channel': 'recording:stop', 'response': {'ok': True, 'value': finished}})
        self.invalid({'channel': 'recording:stop', 'response': {'ok': True, 'value': dict(finished, media=None)}})
        self.invalid({'channel': 'recording:get', 'response': {'ok': True, 'value': dict(recording, media=self.summary)}})
        self.invalid({'channel': 'recording:get', 'response': {'ok': True, 'value': dict(recording, path='/home/user/take.mkv')}})
        # The live view counts the markers dropped into the take (optional for older fixtures).
        for count in [0, 3, 200]:
            self.valid({'channel': 'recording:get', 'response': {'ok': True, 'value': dict(recording, markers=count)}})
        for wrong in [-1, 201, 1.5, '3', None]:
            self.invalid({'channel': 'recording:get', 'response': {'ok': True, 'value': dict(recording, markers=wrong)}})
        saved_but = 'The recording was saved, but its markers or separate sound files could not be kept.'
        self.valid({'channel': 'recording:stop', 'response': {'ok': True, 'value': dict(finished, markers=2, message=saved_but)}})
        # recording:mark drops a marker at the take's media time; the reply is the live view.
        for good in [{'schema_version': '1.0'}, {'schema_version': '1.0', 'note': None},
                     {'schema_version': '1.0', 'note': 'Mistake here'}, {'schema_version': '1.0', 'note': 'x' * 200}]:
            self.valid({'channel': 'recording:mark', 'payload': good, 'response': {'ok': True, 'value': dict(recording, markers=1)}})
        self.valid({'channel': 'recording:mark', 'payload': {'schema_version': '1.0'}, 'response': {'ok': False, 'message': 'x'}})
        for wrong in [{}, {'schema_version': '1.0', 'note': 'x' * 201}, {'schema_version': '1.0', 'note': 5},
                      {'schema_version': '1.0', 'note': 'bad\x00note'}, {'schema_version': '1.0', 'time_us': 5},
                      {'schema_version': '1.0', 'note': 'a', 'path': '/x'}, {'schema_version': '2.0'}]:
            self.invalid({'channel': 'recording:mark', 'payload': wrong, 'response': {'ok': True, 'value': recording}})
        self.invalid({'channel': 'recording:mark', 'response': {'ok': True, 'value': recording}})
        start = {'schema_version': '1.0', 'display_id': 'display-1', 'microphone_id': None}
        self.valid({'channel': 'recording:start', 'payload': start, 'response': {'ok': True, 'value': recording}})
        self.valid({'channel': 'recording:start', 'payload': dict(start, microphone_id='pulse-1'), 'response': {'ok': False, 'message': 'A recording is already in progress.'}})
        self.valid({'channel': 'recording:start', 'payload': dict(start, camera_id='dshow-video-1'), 'response': {'ok': True, 'value': recording}})
        self.valid({'channel': 'recording:start', 'payload': dict(start, camera_id=None), 'response': {'ok': True, 'value': recording}})
        self.valid({'channel': 'recording:start', 'payload': dict(start, desktop_audio=True), 'response': {'ok': True, 'value': recording}})
        self.invalid({'channel': 'recording:start', 'payload': dict(start, desktop_audio='yes'), 'response': {'ok': True, 'value': recording}})
        self.valid({'channel': 'recording:start', 'payload': dict(start, plan_shot_id='s01'), 'response': {'ok': True, 'value': recording}})
        self.invalid({'channel': 'recording:start', 'payload': dict(start, plan_shot_id='../s01'), 'response': {'ok': True, 'value': recording}})
        self.invalid({'channel': 'recording:start', 'payload': dict(start, plan_shot_id=''), 'response': {'ok': True, 'value': recording}})
        self.invalid({'channel': 'recording:start', 'payload': dict(start, camera_id='video=Cam 0'), 'response': {'ok': True, 'value': recording}})
        region = {'x': 0, 'y': 0, 'width': 640, 'height': 360}
        for good in [dict(start, quality='high_quality', codec='hevc', frame_rate=60, capture_method='ddagrab'),
                     dict(start, quality='lossless', frame_rate=30, capture_method='gdigrab'),
                     dict(start, window_id='window-1a2b3c'), dict(start, window_id=None, region=region)]:
            self.valid({'channel': 'recording:start', 'payload': good, 'response': {'ok': True, 'value': recording}})
            self.valid({'channel': 'recording:check', 'payload': good, 'response': {'ok': False, 'message': 'x'}})
        for wrong in [dict(start, quality='small'), dict(start, codec='av1'), dict(start, frame_rate=24), dict(start, frame_rate='60'),
                      dict(start, capture_method='x11grab'), dict(start, window_id='0x1a2b3c;calc'), dict(start, window_id='title=Game'),
                      dict(start, window_id='window-1a2b3c', region=region), dict(start, folder='D:/Takes'), dict(start, path='D:/Takes')]:
            self.invalid({'channel': 'recording:start', 'payload': wrong, 'response': {'ok': True, 'value': recording}})
        for wrong in [dict(start, display_id=':0.0+0,0 -i /etc/passwd'), dict(start, microphone_id='alsa input'), {'display_id': 'display-1'}]:
            self.invalid({'channel': 'recording:start', 'payload': wrong, 'response': {'ok': True, 'value': recording}})

    def test_recording_test_take_channels(self):
        # recording:test records five seconds with the dialog's settings (a start request) and
        # answers one plain line; recording:test-clear stops a running test and deletes its files.
        start = {'schema_version': '1.0', 'display_id': 'display-1', 'microphone_id': 'pulse-1', 'desktop_audio': True,
                 'camera_id': 'v4l2-1', 'quality': 'lossless', 'frame_rate': 30, 'planned_minutes': 60}
        take = '3f6c8a52-9d1b-4c7e-8a40-5b2e1f0c9d37'
        finished = {'status': 'finished', 'take_id': take, 'message': 'Picture and both sounds recorded. Microphone peak -9 dB.',
                    'microphone_peak_db': -9.1, 'computer_sound_peak_db': -18}
        cancelled = {'status': 'cancelled', 'take_id': None, 'message': '', 'microphone_peak_db': None, 'computer_sound_peak_db': None}
        self.valid({'channel': 'recording:test', 'payload': start, 'response': {'ok': True, 'value': finished}})
        self.valid({'channel': 'recording:test', 'payload': start, 'response': {'ok': True, 'value': cancelled}})
        # No playback copy: finished with a message and no id.
        self.valid({'channel': 'recording:test', 'payload': start, 'response': {'ok': True, 'value': dict(finished, take_id=None, microphone_peak_db=None, computer_sound_peak_db=None)}})
        self.valid({'channel': 'recording:test', 'payload': start, 'response': {'ok': False, 'message': 'There is not enough room on the drive.'}})
        self.valid({'channel': 'recording:test-clear', 'response': {'ok': True, 'value': cancelled}})
        for wrong in [dict(start, path='D:/Takes'), dict(start, folder='D:/Takes'), dict(start, seconds=60), dict(start, camera_id='video=Cam 0'),
                      {'display_id': 'display-1'}]:
            self.invalid({'channel': 'recording:test', 'payload': wrong, 'response': {'ok': True, 'value': finished}})
        self.invalid({'channel': 'recording:test', 'response': {'ok': True, 'value': finished}})
        # The page gets a take id, never a path; a cancelled test has neither id nor message.
        for wrong in [dict(finished, take_id='C:/Users/me/take.mkv'), dict(finished, take_id='../take'), dict(finished, status='failed'),
                      dict(finished, message=''), dict(finished, message='x' * 301), dict(finished, message='bad\x00line'),
                      dict(finished, microphone_peak_db=-121), dict(finished, microphone_peak_db=61), dict(finished, microphone_peak_db='-9'),
                      dict(finished, path='/tmp/take.mkv'), dict(cancelled, take_id=take),
                      {key: value for key, value in finished.items() if key != 'computer_sound_peak_db'}]:
            self.invalid({'channel': 'recording:test', 'payload': start, 'response': {'ok': True, 'value': wrong}})
        self.invalid({'channel': 'recording:test-clear', 'payload': {}, 'response': {'ok': True, 'value': cancelled}})
        self.invalid({'channel': 'recording:test-clear', 'response': {'ok': True, 'value': finished, 'extra': 1}})

    def test_obs_audio_tracks_and_camera_align_channels(self):
        media = '3b241101-e2bb-4255-8caf-4136c566a962'
        track = {'track': 2, 'stream_index': 2, 'codec': 'aac', 'channels': 2, 'sample_rate': 48000, 'title': 'Mic'}
        view = {'schema_version': '1.0', 'media_id': media, 'tracks': [track], 'microphone_track': 2,
                'computer_sound_track': 3, 'roles_from': 'default', 'separate_sound': True}
        request = {'schema_version': '1.0', 'media_id': media}
        self.valid({'channel': 'media:audio-tracks', 'payload': request, 'response': {'ok': True, 'value': view}})
        none = dict(view, microphone_track=None, computer_sound_track=None, roles_from='none', separate_sound=False,
                    tracks=[dict(track, title=None)])
        self.valid({'channel': 'media:audio-tracks', 'payload': request, 'response': {'ok': True, 'value': none}})
        setting = dict(request, microphone_track=2, computer_sound_track=3)
        self.valid({'channel': 'media:audio-tracks-set', 'payload': setting, 'response': {'ok': True, 'value': view}})
        self.valid({'channel': 'media:audio-tracks-set', 'payload': dict(request, microphone_track=None, computer_sound_track=None),
                    'response': {'ok': True, 'value': none}})
        for wrong in [dict(setting, path='/x.mkv'), dict(setting, microphone_track=0), dict(setting, computer_sound_track=17),
                      dict(setting, media_id='../x'), {key: value for key, value in setting.items() if key != 'microphone_track'}]:
            self.invalid({'channel': 'media:audio-tracks-set', 'payload': wrong, 'response': {'ok': True, 'value': view}})
        for wrong in [dict(view, roles_from='guess'), dict(view, path='/x.mka'), dict(view, tracks=[dict(track, path='/x')]),
                      dict(view, microphone_track=0)]:
            self.invalid({'channel': 'media:audio-tracks', 'payload': request, 'response': {'ok': True, 'value': wrong}})
        camera = {'schema_version': '1.0', 'project_id': 'project-1'}
        aligned = dict(camera, method='audio', offset_us=1300000, confidence=0.93)
        self.valid({'channel': 'camera:align', 'payload': camera, 'response': {'ok': True, 'value': aligned}})
        self.valid({'channel': 'camera:align', 'payload': camera,
                    'response': {'ok': True, 'value': dict(aligned, method='file_times', confidence=None)}})
        for wrong in [dict(aligned, method='guess'), dict(aligned, confidence=1.5), dict(aligned, offset_us=900000000),
                      dict(aligned, path='/x.mkv')]:
            self.invalid({'channel': 'camera:align', 'payload': camera, 'response': {'ok': True, 'value': wrong}})

    def test_camera_and_layout_channels_carry_no_paths(self):
        view = {'schema_version': '1.0', 'project_id': 'project-1', 'linked': True, 'file_name': 'Camera.mkv',
                'offset_us': 100000, 'width': 1280, 'height': 720,
                'cameras': [{'source_id': 'source-a', 'offset_us': 100000, 'width': 1280, 'height': 720},
                            {'source_id': 'source-b', 'offset_us': -5000, 'width': 1920, 'height': 1080}]}
        idle = dict(view, linked=False, file_name=None, offset_us=0, width=None, height=None, cameras=[])
        request = {'schema_version': '1.0', 'project_id': 'project-1'}
        for channel in ['camera:get', 'camera:choose', 'camera:remove']:
            self.valid({'channel': channel, 'payload': request, 'response': {'ok': True, 'value': view}})
            self.valid({'channel': channel, 'payload': request, 'response': {'ok': True, 'value': idle}})
        for wrong in [dict(view, cameras=[dict(view['cameras'][0], path='/x.mkv')]),
                      dict(view, cameras=[dict(view['cameras'][0], source_id='../x')]),
                      {key: value for key, value in view.items() if key != 'cameras'}]:
            self.invalid({'channel': 'camera:get', 'payload': request, 'response': {'ok': True, 'value': wrong}})
        self.valid({'channel': 'camera:offset', 'payload': dict(request, offset_us=-100000), 'response': {'ok': True, 'value': view}})
        for wrong in [dict(request, path='/home/user/camera.mkv'), dict(request, offset_us=900000000)]:
            self.invalid({'channel': 'camera:offset', 'payload': wrong, 'response': {'ok': True, 'value': view}})
        self.invalid({'channel': 'camera:get', 'payload': request, 'response': {'ok': True, 'value': dict(view, path='/x.mkv')}})
        draft = {'schema_version': '1.0', 'projectId': '3f2b9d1e-6c4a-4b7e-8a15-2d9c1e7f4a60',
                 'draftId': 'draft-1', 'baseRevisionId': '4a1c8e2f-7d3b-4c9a-9b26-3e8d2f1a5b71',
                 'expectedSequence': 3, 'expectedTimelineSha256': 'a' * 64, 'layoutId': None,
                 'atUs': 1000000, 'kind': 'pip', 'corner': 'bottom_right', 'size': 0.24, 'shape': 'circle',
                 'faceZoom': 1, 'focusX': 0.5, 'focusY': 0.5, 'moveUs': 600000}
        for wrong in [dict(draft, kind='carousel'), dict(draft, size=0.9), dict(draft, corner='middle'), dict(draft, extra=1)]:
            self.invalid({'channel': 'projects:manual-layout', 'payload': wrong, 'response': {'ok': False, 'message': 'x'}})
        self.valid({'channel': 'projects:manual-layout', 'payload': draft, 'response': {'ok': False, 'message': 'The draft changed. Try again.'}})

    def test_undefined_requests_are_absent_not_null_or_paths(self):
        for channel in ['list', 'import', 'cancel']:
            for payload in [None, {}, {'path': '/private/video.mkv'}]:
                self.invalid({'channel': 'library:' + channel, 'payload': payload, 'response': {'ok': False, 'message': ''}})
        value = deepcopy(self.frame)
        value['payload']['path'] = '/private/video.mkv'
        self.invalid(value)
        value = deepcopy(self.frame)
        value['payload']['id'] = '../private/video.mkv'
        self.invalid(value)

    def test_request_bounds_and_unknown_channels(self):
        for time in [-1, 0.5, 9007199254740992, '0', None]:
            value = deepcopy(self.frame)
            value['payload']['timeUs'] = time
            self.invalid(value)
        value = deepcopy(self.frame)
        value['channel'] = 'library:delete'
        self.invalid(value)

    def test_wrong_reply_types_and_excess_fields(self):
        for channel, wrong in [('list', None), ('import', []), ('cancel', {}), ('frame', self.summary)]:
            value = {'channel': 'library:' + channel, 'response': {'ok': True, 'value': wrong}}
            if channel == 'frame':
                value['payload'] = self.frame['payload']
            self.invalid(value)
        for extra in ['message', 'path', 'stderr']:
            value = deepcopy(self.frame)
            value['response'][extra] = '/private/example'
            self.invalid(value)
        value = deepcopy(self.frame)
        value['response']['value']['path'] = '/private/example'
        self.invalid(value)

    def test_transcription_exchange_is_path_free_and_job_bound(self):
        exchange = json.loads((ROOT / 'docs/examples/desktop_ipc_transcription.example.json').read_text(encoding='utf8'))
        self.valid(exchange)
        value = deepcopy(exchange)
        value['payload']['source_path'] = '/private/source.mkv'
        self.invalid(value)
        value = deepcopy(exchange)
        value['response']['value']['job']['job_id'] = '../other-job'
        self.invalid(value)
        value = deepcopy(exchange)
        value['response']['value']['results'] = [{'source_id': 'source-001', 'path': '/private/transcript.json'}]
        self.invalid(value)

    def test_transcript_correction_exchange_is_head_bound_and_path_free(self):
        exchange = json.loads((ROOT / 'docs/examples/desktop_ipc_transcript_correction.example.json').read_text(encoding='utf8'))
        self.valid(exchange)
        for request_patch in [
            {'audio_path': '/private/source.mkv'},
            {'expectedSequence': -1},
            {'replacementText': ''},
        ]:
            value = deepcopy(exchange)
            value['payload'].update(request_patch)
            self.invalid(value)
        value = deepcopy(exchange)
        value['response']['value']['transcriptEdits'][0]['word_id'] = '../private'
        self.invalid(value)

    def test_transcript_cut_exchange_is_head_bound_and_path_free(self):
        exchange = json.loads((ROOT / 'docs/examples/desktop_ipc_transcript_cut.example.json').read_text(encoding='utf8'))
        self.valid(exchange)
        for request_patch in [
            {'source_path': '/private/source.mkv'},
            {'expectedSequence': -1},
            {'startWordId': '../private'},
            {'endWordId': ''},
        ]:
            value = deepcopy(exchange)
            value['payload'].update(request_patch)
            self.invalid(value)
        value = deepcopy(exchange)
        value['response']['value']['clips'][0]['sourceStartUs'] = -1
        self.invalid(value)

    def test_frame_and_summary_limits(self):
        for field, bad in [('width', 16777217), ('height', 0), ('rgbaBase64', 'not base64!?')]:
            value = deepcopy(self.frame)
            value['response']['value'][field] = bad
            self.invalid(value)
        # Avoid allocating an 89 MB test string: test the declared string bound independently.
        frame_string = self.schema['$defs']['frame']['properties']['rgbaBase64']
        self.assertEqual(frame_string['maxLength'], 4 * ((16777216 * 4 + 2) // 3))
        for name in ['/private/video.mkv', 'C:\\private\\video.mkv', 'bad\x00name', 'x' * 256]:
            summary = deepcopy(self.summary)
            summary['name'] = name
            self.invalid({'channel': 'library:import', 'response': {'ok': True, 'value': summary}})
        self.invalid({'channel': 'library:list', 'response': {'ok': True, 'value': [self.summary, self.summary]}})

    def test_preferences_channels_and_schema_consistency(self):
        preferences_schema = json.loads((ROOT / 'docs/schemas/desktop_preferences.schema.json').read_text(encoding='utf8'))
        for field in ['type', 'additionalProperties', 'required', 'properties']:
            self.assertEqual(self.schema['$defs']['preferences'][field], preferences_schema[field])
        for scale in [1, 1.25, 1.5, 2]:
            value = {'interfaceScale': scale}
            self.valid({'channel': 'preferences:get', 'response': {'ok': True, 'value': value}})
            self.valid({'channel': 'preferences:set', 'payload': value, 'response': {'ok': True, 'value': value}})
        for policy in ['any', 'copyright_free']:
            value = {'interfaceScale': 1, 'assetPolicy': policy}
            self.valid({'channel': 'preferences:set', 'payload': value, 'response': {'ok': True, 'value': value}})
        for policy in ['', 'none', None, True]:
            self.invalid({'channel': 'preferences:set', 'payload': {'interfaceScale': 1, 'assetPolicy': policy}, 'response': {'ok': True, 'value': {'interfaceScale': 1}}})
        self.valid({'channel': 'preferences:get', 'response': {'ok': False, 'message': 'Settings could not be loaded.'}})
        self.valid({'channel': 'preferences:set', 'payload': {'interfaceScale': 1}, 'response': {'ok': False, 'message': 'Settings could not be saved.'}})

    def test_preferences_reject_payload_and_reply_drift(self):
        valid = {'interfaceScale': 1.25}
        for payload in [None, {}, {'interfaceScale': 1}]:
            self.invalid({'channel': 'preferences:get', 'payload': payload, 'response': {'ok': True, 'value': valid}})
        self.invalid({'channel': 'preferences:set', 'response': {'ok': True, 'value': valid}})
        for wrong in [None, {}, [], {'interfaceScale': 3}, {'interfaceScale': '1'}, {'interfaceScale': True}, {'interfaceScale': 1, 'path': '/private/settings.json'}]:
            self.invalid({'channel': 'preferences:set', 'payload': wrong, 'response': {'ok': True, 'value': valid}})
            self.invalid({'channel': 'preferences:get', 'response': {'ok': True, 'value': wrong}})
            self.invalid({'channel': 'preferences:set', 'payload': valid, 'response': {'ok': True, 'value': wrong}})

    def test_creator_profile_channels_hold_only_the_profile_and_no_path(self):
        profile = json.loads((ROOT / 'docs/examples/creator_profile.example.json').read_text(encoding='utf8'))
        Draft202012Validator(
            json.loads((ROOT / 'docs/schemas/creator_profile.schema.json').read_text(encoding='utf8'))
        ).validate(profile)
        for channel in ['creator-profile:get']:
            self.valid({'channel': channel, 'response': {'ok': True, 'value': profile}})
            self.valid({'channel': channel, 'response': {'ok': False, 'message': 'The creator profile could not be loaded.'}})
            self.invalid({'channel': channel, 'payload': {}, 'response': {'ok': True, 'value': profile}})
        self.valid({'channel': 'creator-profile:save', 'payload': profile, 'response': {'ok': True, 'value': dict(profile, revision=4)}})
        self.valid({'channel': 'creator-profile:save', 'payload': profile,
                    'response': {'ok': False, 'message': 'The creator profile changed since this page loaded it.'}})
        # Export and import take no payload: the page never sends a path.
        self.valid({'channel': 'creator-profile:export', 'response': {'ok': True, 'value': {'exported': True}}})
        self.valid({'channel': 'creator-profile:export', 'response': {'ok': True, 'value': {'exported': False}}})
        self.invalid({'channel': 'creator-profile:export', 'payload': {'path': 'C:\\x.json'}, 'response': {'ok': True, 'value': {'exported': True}}})
        self.invalid({'channel': 'creator-profile:export', 'response': {'ok': True, 'value': {'exported': True, 'path': 'C:\\x.json'}}})
        self.valid({'channel': 'creator-profile:import', 'response': {'ok': True, 'value': profile}})
        self.valid({'channel': 'creator-profile:import', 'response': {'ok': True, 'value': None}})
        self.invalid({'channel': 'creator-profile:import', 'payload': {'path': 'C:\\x.json'}, 'response': {'ok': True, 'value': profile}})
        proposal = {'id': 'proposal-1', 'description': 'Undo of a Claude zoom at 0:42',
                    'text': 'Avoid zooms like the one at 0:42 unless asked.', 'source': 'Undo of a Claude zoom at 0:42'}
        self.valid({'channel': 'creator-profile:lesson-proposals', 'response': {'ok': True, 'value': [proposal]}})
        self.valid({'channel': 'creator-profile:lesson-proposals', 'response': {'ok': True, 'value': []}})
        self.invalid({'channel': 'creator-profile:lesson-proposals', 'payload': {}, 'response': {'ok': True, 'value': []}})
        self.invalid({'channel': 'creator-profile:lesson-proposals', 'response': {'ok': True, 'value': [dict(proposal, extra=1)]}})
        self.valid({'channel': 'creator-profile:lesson-keep', 'payload': {'id': 'proposal-1'}, 'response': {'ok': True, 'value': profile}})
        self.valid({'channel': 'creator-profile:lesson-keep', 'payload': {'id': 'proposal-1', 'text': 'Edited.'}, 'response': {'ok': True, 'value': profile}})
        self.invalid({'channel': 'creator-profile:lesson-keep', 'payload': {'id': 'proposal-1', 'text': 'x' * 301}, 'response': {'ok': True, 'value': profile}})
        self.invalid({'channel': 'creator-profile:lesson-keep', 'payload': {'id': 'proposal-1', 'path': 'C:\\x'}, 'response': {'ok': True, 'value': profile}})
        self.valid({'channel': 'creator-profile:lesson-dismiss', 'payload': {'id': 'proposal-1'}, 'response': {'ok': True, 'value': []}})
        self.invalid({'channel': 'creator-profile:lesson-dismiss', 'payload': {}, 'response': {'ok': True, 'value': []}})
        # Drift and limits.
        def changed(patch):
            value = json.loads(json.dumps(profile))
            patch(value)
            return value
        for wrong in [
            changed(lambda v: v.update(extra=1)),
            changed(lambda v: v['pacing'].update(roughCutPreset='extreme')),
            changed(lambda v: v.update(notes='n' * 2001)),
            changed(lambda v: v.update(notes='bad\u0000note')),
            changed(lambda v: v.update(lessons=[dict(v['lessons'][0], id='l%d' % i) for i in range(51)])),
            changed(lambda v: v['lessons'][0].update(text='t' * 301)),
            changed(lambda v: v['voice'].update(loudnessLufs=-18)),
            changed(lambda v: v['type'].update(accentColor='blue')),
            changed(lambda v: v['sound'].update(musicUnderSpeechDb=3)),
            changed(lambda v: v.update(revision=-1)),
        ]:
            self.invalid({'channel': 'creator-profile:save', 'payload': wrong, 'response': {'ok': True, 'value': profile}})
            self.invalid({'channel': 'creator-profile:get', 'response': {'ok': True, 'value': wrong}})
            self.invalid({'channel': 'creator-profile:import', 'response': {'ok': True, 'value': wrong}})
        self.invalid({'channel': 'creator-profile:save', 'response': {'ok': True, 'value': profile}})

    def test_project_overview_is_read_only_and_path_free(self):
        project_id = 'project-1'
        source_id = '11111111-1111-4111-8111-111111111111'
        payload = {'schema_version': '1.0', 'project_id': project_id}
        view = {
            'schema_version': '1.0',
            'project_id': project_id,
            'name': 'Trailer',
            'tasks': [
                {'kind': 'plan_must_missing', 'step': 'plan', 'label': '1 must-have shot has no take', 'count': 1},
                {'kind': 'export_not_done', 'step': 'export', 'label': 'The video is not exported yet', 'count': None},
            ],
            'takes': [{
                'source_id': source_id, 'name': 'take.mp4', 'duration_us': 5000000,
                'created_at': '2026-12-10T10:00:00Z', 'started_at': None, 'ended_at': None, 'markers': 2, 'health': 'ok',
                'shots': [{'shot_id': 's01', 'title': 'Intro', 'state': 'kept', 'chosen': True, 'usable': True}],
            }],
            'versions': [{
                'id': 'tx-1', 'at': '2026-12-10T10:05:00Z', 'origin': 'claude',
                'summary': 'Cut the pause', 'changes': 3,
            }],
            'deliverables': [
                {'kind': 'video', 'name': 'trailer.mp4', 'size_bytes': 1000, 'at': None, 'exists': True, 'url': None},
                {'kind': 'youtube_upload', 'name': 'Trailer', 'size_bytes': 1000, 'at': '2026-12-10T11:00:00Z',
                 'exists': True, 'url': 'https://www.youtube.com/watch?v=abcdef12'},
            ],
        }
        frame = {'channel': 'project:overview', 'payload': payload, 'response': {'ok': True, 'value': view}}
        self.valid(frame)
        self.valid({'channel': 'project:overview', 'payload': payload,
                    'response': {'ok': False, 'message': 'Open this project first.'}})
        empty = dict(view, tasks=[], takes=[], versions=[], deliverables=[])
        self.valid({'channel': 'project:overview', 'payload': payload, 'response': {'ok': True, 'value': empty}})
        self.invalid(dict(frame, payload=dict(payload, path='C:\\x')))
        self.invalid(dict(frame, payload=dict(payload, schema_version='2.0')))
        self.invalid({'channel': 'project:overview', 'response': {'ok': True, 'value': view}})
        for mutate in [
            lambda v: v['takes'][0].update(name='C:\\Users\\me\\take.mp4'),
            lambda v: v['takes'][0].update(name='/home/me/videos/take.mp4'),
            lambda v: v['versions'][0].update(summary='Edited \\\\server\\share\\x.mp4'),
            lambda v: v['deliverables'][0].update(name='D:/exports/trailer.mp4'),
            lambda v: v['deliverables'][0].update(path='C:\\x'),
            lambda v: v['deliverables'][1].update(url='https://example.com/x'),
            lambda v: v['versions'][0].update(origin='astra'),
            lambda v: v['tasks'][0].update(step='review'),
            lambda v: v['takes'][0].update(health='gone'),
            lambda v: v.update(extra=1),
        ]:
            bad = deepcopy(frame)
            mutate(bad['response']['value'])
            self.invalid(bad)

    def test_plan_channels_hold_one_plan_and_no_path(self):
        plan = json.loads((ROOT / 'docs/examples/project_plan.example.json').read_text(encoding='utf8'))
        Draft202012Validator(
            json.loads((ROOT / 'docs/schemas/project_plan.schema.json').read_text(encoding='utf8'))
        ).validate(plan)
        project_id = plan['project_id']
        source_id = plan['shots'][0]['takes'][0]['source_id']
        get = {'schema_version': '1.0', 'project_id': project_id}
        self.valid({'channel': 'plan:get', 'payload': get, 'response': {'ok': True, 'value': plan}})
        self.valid({'channel': 'plan:get', 'payload': get, 'response': {'ok': False, 'message': 'The plan could not be loaded.'}})
        self.invalid({'channel': 'plan:get', 'response': {'ok': True, 'value': plan}})
        self.invalid({'channel': 'plan:get', 'payload': dict(get, path='C:\\x'), 'response': {'ok': True, 'value': plan}})
        self.invalid({'channel': 'plan:get', 'payload': dict(get, project_id='not-an-id'), 'response': {'ok': True, 'value': plan}})
        suggestion = {'shot_id': 's01', 'source_id': source_id, 'start_us': 1000000, 'end_us': 5000000}
        self.valid({'channel': 'plan:suggest-links', 'payload': get, 'response': {'ok': True, 'value': {'suggestions': [suggestion]}}})
        self.valid({'channel': 'plan:suggest-links', 'payload': get, 'response': {'ok': True, 'value': {'suggestions': []}}})
        self.invalid({'channel': 'plan:suggest-links', 'payload': get, 'response': {'ok': True, 'value': {'suggestions': [dict(suggestion, path='C:\\x')]}}})
        self.invalid({'channel': 'plan:suggest-links', 'payload': get, 'response': {'ok': True, 'value': {'suggestions': [dict(suggestion, start_us=None)]}}})
        link = {'shot_id': 's01', 'source_id': source_id, 'start_us': None, 'end_us': None}
        shot = {k: plan['shots'][0][k] for k in ['title', 'purpose', 'on_screen', 'say', 'est_seconds', 'priority', 'pickup', 'pickup_of']}
        changes = [
            {'kind': 'set_text', 'field': 'idea', 'text': 'A new idea.'},
            {'kind': 'note_set', 'note': {'id': None, 'text': 'A note.', 'source': 'pasted'}},
            {'kind': 'note_remove', 'note_id': 'n1'},
            {'kind': 'check_set', 'item': {'id': 'c1', 'text': 'Turn off notifications', 'done': True}},
            {'kind': 'check_remove', 'item_id': 'c1'},
            {'kind': 'shot_add', 'shot': shot, 'position': None},
            {'kind': 'shot_update', 'shot_id': 's01', 'fields': {'title': 'Install it'}},
            {'kind': 'shot_remove', 'shot_id': 's01', 'unlink': True},
            {'kind': 'shot_move', 'shot_id': 's01', 'to_index': 0},
            dict(link, kind='take_link', state='proposed', chosen=False),
            dict(link, kind='take_unlink'),
            dict(link, kind='take_keep'),
            dict(link, kind='take_choose'),
            {'kind': 'restore_version', 'revision': 3},
            {'kind': 'template_load', 'template_id': 'zero-to-hero'},
        ]
        for change in changes:
            request = {'schema_version': '1.0', 'project_id': project_id, 'base_revision': 7, 'change': change}
            self.valid({'channel': 'plan:update', 'payload': request, 'response': {'ok': True, 'value': dict(plan, revision=8)}})
        request = {'schema_version': '1.0', 'project_id': project_id, 'base_revision': 7, 'change': changes[0]}
        self.valid({'channel': 'plan:update', 'payload': request,
                    'response': {'ok': False, 'message': 'The plan changed. Reload it and try again.'}})
        self.invalid({'channel': 'plan:update', 'response': {'ok': True, 'value': plan}})
        for wrong in [
            dict(request, base_revision=-1),
            dict(request, path='C:\\x'),
            {k: v for k, v in request.items() if k != 'base_revision'},
            dict(request, change={'kind': 'set_text', 'field': 'title', 'text': 'x'}),
            dict(request, change={'kind': 'set_text', 'field': 'idea', 'text': 'x', 'extra': 1}),
            dict(request, change={'kind': 'shot_update', 'shot_id': 's01', 'fields': {}}),
            dict(request, change={'kind': 'shot_update', 'shot_id': 's01', 'fields': {'takes': []}}),
            dict(request, change={'kind': 'shot_update', 'shot_id': 's01', 'fields': {'priority': 'urgent'}}),
            dict(request, change=dict(link, kind='take_link', state='proposed')),
            dict(request, change=dict(link, kind='take_link', state='kept', chosen=True, extra=1)),
            dict(request, change=dict(link, kind='take_keep', source_id='not-an-id')),
            dict(request, change={'kind': 'restore_version', 'revision': 0}),
            dict(request, change={'kind': 'shot_remove', 'shot_id': 's01'}),
            dict(request, change={'kind': 'template_load', 'template_id': '../zero-to-hero'}),
            dict(request, change={'kind': 'template_load', 'template_id': 'C:\\t\\zero.json'}),
            dict(request, change={'kind': 'template_load', 'template_id': 'zero-to-hero', 'path': 'C:\\x'}),
            dict(request, change={'kind': 'template_load'}),
        ]:
            self.invalid({'channel': 'plan:update', 'payload': wrong, 'response': {'ok': True, 'value': plan}})

        def changed(patch):
            value = json.loads(json.dumps(plan))
            patch(value)
            return value
        for wrong in [
            changed(lambda v: v.update(extra=1)),
            changed(lambda v: v.update(idea='i' * 1001)),
            changed(lambda v: v['shots'][0].update(priority='urgent')),
            changed(lambda v: v['shots'][0]['takes'][0].update(state='maybe')),
            changed(lambda v: v['shots'][0]['takes'][0].update(source_id='C:\\media\\a.mp4')),
            changed(lambda v: v['shots'][0].update(takes=[v['shots'][0]['takes'][0]] * 9)),
            changed(lambda v: v.update(shots=[v['shots'][0]] * 201)),
            changed(lambda v: v['recording_plan'].update(checklist=[v['recording_plan']['checklist'][0]] * 51)),
            changed(lambda v: v.update(revision=-1)),
            changed(lambda v: v.update(updated_at='yesterday')),
        ]:
            self.invalid({'channel': 'plan:get', 'payload': get, 'response': {'ok': True, 'value': wrong}})

    def test_shipped_plan_template_matches_its_schema(self):
        schema = json.loads((ROOT / 'docs/schemas/plan_template.schema.json').read_text(encoding='utf8'))
        Draft202012Validator.check_schema(schema)
        validator = Draft202012Validator(schema, registry=self.validator._registry)
        template = json.loads((ROOT / 'apps/desktop/resources/plan-templates/zero-to-hero.json').read_text(encoding='utf8'))
        validator.validate(template)
        for wrong in [
            dict(template, extra=1),
            dict(template, shots=[dict(template['shots'][0], takes=[])]),
            dict(template, shots=[{k: v for k, v in template['shots'][0].items() if k != 'part'}]),
            dict(template, shots=[dict(template['shots'][0], priority='urgent')]),
            dict(template, template=dict(template['template'], id='Zero To Hero')),
        ]:
            self.assertFalse(validator.is_valid(wrong))

    def test_shortcut_preferences_and_status(self):
        base = {'interfaceScale': 1}
        for shortcuts in [{}, {'edit.split': 'X'}, {'record.start': 'CommandOrControl+Alt+R', 'edit.zoom': None},
                          {'record.mark': 'CommandOrControl+Shift+F8'}, {'record.mark': None},
                          {'frame.next': 'Right', 'settings.open': 'CommandOrControl+,'}]:
            value = dict(base, shortcuts=shortcuts)
            self.valid({'channel': 'preferences:set', 'payload': value, 'response': {'ok': True, 'value': value}})
        for wrong in [{'unknown.action': 'X'}, {'edit.split': 'x'}, {'edit.split': 'Ctrl+S'}, {'edit.split': 5},
                      {'edit.split': 'Shift+Alt+S'}, {'edit.split': 'Tab'}]:
            self.invalid({'channel': 'preferences:set', 'payload': dict(base, shortcuts=wrong),
                          'response': {'ok': True, 'value': base}})
        for unavailable in [[], ['record.pause'], ['record.start', 'record.stop'], ['record.mark']]:
            self.valid({'channel': 'shortcuts:status', 'response': {'ok': True, 'value': {'unavailable': unavailable}}})
        for wrong in [['edit.split'], ['record.stop', 'record.stop'], ['nope']]:
            self.invalid({'channel': 'shortcuts:status', 'response': {'ok': True, 'value': {'unavailable': wrong}}})
        self.invalid({'channel': 'shortcuts:status', 'payload': {}, 'response': {'ok': True, 'value': {'unavailable': []}}})

    def test_publish_channels(self):
        request = {'schema_version': '1.0', 'project_id': 'project-1', 'kind': 'video', 'subject_id': 'project-1'}
        kit = {
            'schema_version': '1.0', 'tone': 'casual', 'writtenBy': 'draft', 'updatedAt': '2026-11-06T10:00:00.000Z',
            'subject': {'kind': 'video', 'id': 'project-1', 'name': 'Trailer', 'durationUs': 400000000},
            'youtube': {'title': 'Trailer', 'titleIdeas': [], 'intro': 'About it.',
                        'chapters': [{'startUs': 0, 'title': 'A'}, {'startUs': 60000000, 'title': 'B'}, {'startUs': 120000000, 'title': 'C'}],
                        'tags': ['skyforge']},
            'posts': {'x': 'x', 'redditTitle': 'r', 'redditBody': 'b', 'linkedin': 'l', 'discord': 'd'},
        }
        view = {'kit': kit, 'folder': 'C:/Videos/Urushi/Trailer/Publish', 'message': None}
        empty = {'kit': None, 'folder': None, 'message': None}
        for channel in ['publish:get', 'publish:draft', 'publish:folder', 'publish:studio']:
            for value in [view, empty]:
                self.valid({'channel': channel, 'payload': request, 'response': {'ok': True, 'value': value}})
            self.valid({'channel': channel, 'payload': dict(request, tone='funny'), 'response': {'ok': False, 'message': 'x'}})
            for wrong in [dict(request, kind='film'), dict(request, project_id='../x'), dict(request, extra=1)]:
                self.invalid({'channel': channel, 'payload': wrong, 'response': {'ok': True, 'value': empty}})
        save = dict(request, kit=kit)
        self.valid({'channel': 'publish:save', 'payload': save, 'response': {'ok': True, 'value': view}})
        long_title = dict(kit, youtube=dict(kit['youtube'], title='t' * 101))
        self.invalid({'channel': 'publish:save', 'payload': dict(request, kit=long_title), 'response': {'ok': True, 'value': view}})
        self.invalid({'channel': 'publish:save', 'payload': request, 'response': {'ok': True, 'value': view}})
        community = {'name': 'r/skyforge', 'flair': 'Mod Showcase', 'titlePrefix': '[Mod]', 'note': 'n',
                     'title': '[Mod] Trailer', 'body': 'b'}
        with_posts = dict(kit, posts=dict(kit['posts'], redditCommunities=[community]))
        self.valid({'channel': 'publish:save', 'payload': dict(request, kit=with_posts), 'response': {'ok': True, 'value': dict(view, kit=with_posts)}})
        for wrong in [dict(community, name='skyforge'), dict(community, title='t' * 301), dict(community, extra=1)]:
            self.invalid({'channel': 'publish:save', 'payload': dict(request, kit=dict(kit, posts=dict(kit['posts'], redditCommunities=[wrong]))),
                          'response': {'ok': True, 'value': view}})

    def test_publish_proposal_channels(self):
        request = {'schema_version': '1.0', 'project_id': 'project-1', 'kind': 'video', 'subject_id': 'project-1'}
        proposal = {
            'schema_version': '1.0', 'id': 'abc123', 'created_at': '2026-12-10T10:00:00.000Z', 'duration_us': 400000000,
            'titles': ['A title', 'Another'], 'description': 'About it.',
            'chapters': [{'start_us': 0, 'title': 'A'}, {'start_us': 60000000, 'title': 'B'}, {'start_us': 120000000, 'title': 'C'}],
            'tags': ['skyforge'], 'posts': {'x': 'x', 'reddit_title': 'r', 'reddit_body': 'b'},
            'thumbnails': [{'frame_time_us': 5000000, 'overlay_text': 'WOW', 'idea': 'Face'},
                           {'frame_time_us': 90000000, 'overlay_text': 'Look', 'idea': 'Map'}],
            'accepted': ['title'],
        }
        empty = {'kit': None, 'folder': None, 'message': None, 'proposal': None, 'running': True}
        for channel in ['publish:propose-start', 'publish:proposal']:
            for value in [empty, dict(empty, proposal=proposal, running=False)]:
                self.valid({'channel': channel, 'payload': request, 'response': {'ok': True, 'value': value}})
            self.valid({'channel': channel, 'payload': request, 'response': {'ok': False, 'message': 'x'}})
            for wrong in [dict(request, kind='short'), dict(request, extra=1)]:
                self.invalid({'channel': channel, 'payload': wrong, 'response': {'ok': True, 'value': empty}})
            for wrong in [dict(proposal, chapters=[{'start_us': 0, 'title': 'A', 'extra': 1}]),
                          dict(proposal, thumbnails=proposal['thumbnails'][:1]),
                          dict(proposal, titles=['t' * 101]), dict(proposal, accepted=['publish'])]:
                self.invalid({'channel': channel, 'payload': request,
                              'response': {'ok': True, 'value': dict(empty, proposal=wrong)}})
        accept = dict(request, proposal_id='abc123', fields=['title', 'chapters', 'thumbnails'], title_index=1)
        self.valid({'channel': 'publish:proposal-accept', 'payload': accept, 'response': {'ok': True, 'value': empty}})
        for wrong in [dict(accept, fields=[]), dict(accept, fields=['title', 'title']), dict(accept, fields=['upload']),
                      dict(accept, title_index=5), dict(accept, kind='short'), request]:
            self.invalid({'channel': 'publish:proposal-accept', 'payload': wrong, 'response': {'ok': True, 'value': empty}})

    def test_publish_thumbnail_render_channel(self):
        request = {'schema_version': '1.0', 'project_id': 'project-1', 'kind': 'video', 'subject_id': 'project-1',
                   'concept_index': 1, 'proposal_id': 'abc123'}
        view = {'concept_index': 1, 'width': 1280, 'height': 720, 'bytes': 250000,
                'url': 'urushi://app/thumbnails/project-1/1/0a1b2c3d4e5f'}
        self.valid({'channel': 'publish:thumbnail-render', 'payload': request, 'response': {'ok': True, 'value': view}})
        self.valid({'channel': 'publish:thumbnail-render', 'payload': request, 'response': {'ok': False, 'message': 'x'}})
        for wrong in [dict(request, concept_index=3), dict(request, concept_index=-1), dict(request, kind='short'),
                      dict(request, path='C:/x.jpg'), {k: v for k, v in request.items() if k != 'concept_index'},
                      {k: v for k, v in request.items() if k != 'proposal_id'}, dict(request, proposal_id='../x')]:
            self.invalid({'channel': 'publish:thumbnail-render', 'payload': wrong, 'response': {'ok': True, 'value': view}})
        for wrong in [dict(view, width=1920), dict(view, bytes=3 * 1024 * 1024), dict(view, url='C:/thumbs/1.jpg'),
                      dict(view, url='urushi://app/thumbnails/project-1/1/..'), dict(view, path='C:/x.jpg')]:
            self.invalid({'channel': 'publish:thumbnail-render', 'payload': request, 'response': {'ok': True, 'value': wrong}})

    def test_publish_thumbnail_use_channel(self):
        request = {'schema_version': '1.0', 'project_id': 'project-1', 'kind': 'video', 'subject_id': 'project-1',
                   'concept_index': 2, 'proposal_id': 'abc123'}
        saved = {'kit': None, 'folder': None, 'message': 'Thumbnail saved.'}
        self.valid({'channel': 'publish:thumbnail-use', 'payload': request, 'response': {'ok': True, 'value': saved}})
        self.valid({'channel': 'publish:thumbnail-use', 'payload': request, 'response': {'ok': False, 'message': 'x'}})
        for wrong in [dict(request, concept_index=3), dict(request, kind='short'), dict(request, path='C:/x.jpg'),
                      {k: v for k, v in request.items() if k != 'concept_index'},
                      {k: v for k, v in request.items() if k != 'proposal_id'}]:
            self.invalid({'channel': 'publish:thumbnail-use', 'payload': wrong, 'response': {'ok': True, 'value': saved}})

    def test_reddit_package_channels_never_post_and_carry_no_path(self):
        stored = json.loads((ROOT / 'docs/examples/reddit_communities.example.json').read_text(encoding='utf8'))
        Draft202012Validator(
            json.loads((ROOT / 'docs/schemas/reddit_communities.schema.json').read_text(encoding='utf8'))
        ).validate(stored)
        self.valid({'channel': 'reddit:communities-get', 'response': {'ok': True, 'value': stored}})
        self.valid({'channel': 'reddit:communities-save', 'payload': stored, 'response': {'ok': True, 'value': stored}})
        self.valid({'channel': 'reddit:communities-save', 'payload': stored, 'response': {'ok': False, 'message': 'x'}})
        community = stored['communities'][0]
        for wrong in [dict(community, name='r/ab'), dict(community, name='r/a-b'), dict(community, title_template='no title'),
                      dict(community, title_template='{title} {oops}'), dict(community, max_title_length=301),
                      dict(community, post_type='text'), dict(community, extra=1)]:
            self.invalid({'channel': 'reddit:communities-save', 'payload': dict(stored, communities=[wrong]),
                          'response': {'ok': True, 'value': stored}})
        self.invalid({'channel': 'reddit:communities-save', 'payload': dict(stored, communities=[community] * 13),
                      'response': {'ok': True, 'value': stored}})
        package = {'name': 'r/example', 'post_type': 'video', 'title': '[Video] Trailer', 'body': 'Text',
                   'link': 'https://youtu.be/abcDEF123_-', 'flair': 'Showcase', 'checklist': ['Read the rules.'],
                   'submit_url': 'https://www.reddit.com/r/example/submit'}
        view = {'packages': [package, dict(package, link=None)], 'has_link': True, 'message': None}
        request = {'project_id': 'project-1'}
        self.valid({'channel': 'reddit:packages', 'payload': request, 'response': {'ok': True, 'value': view}})
        for wrong in [dict(package, submit_url='https://evil.example/r/example/submit'),
                      dict(package, link='https://evil.example/x'), dict(package, title='x' * 301),
                      dict(package, extra=1)]:
            self.invalid({'channel': 'reddit:packages', 'payload': request,
                          'response': {'ok': True, 'value': dict(view, packages=[wrong])}})
        self.invalid({'channel': 'reddit:packages', 'payload': dict(request, project_id='../x'),
                      'response': {'ok': True, 'value': view}})
        copy = {'project_id': 'project-1', 'name': 'r/example', 'part': 'title'}
        self.valid({'channel': 'reddit:copy', 'payload': copy, 'response': {'ok': True, 'value': {'copied': True}}})
        for wrong in [dict(copy, part='all'), dict(copy, name='example'), dict(copy, text='x'), dict(copy, name='r/a/b')]:
            self.invalid({'channel': 'reddit:copy', 'payload': wrong, 'response': {'ok': True, 'value': {'copied': True}}})
        # Opening takes only a community name: the page never sends a URL.
        self.valid({'channel': 'reddit:open-submit', 'payload': {'name': 'r/example'},
                    'response': {'ok': True, 'value': {'opened': True}}})
        for wrong in [{'name': 'https://www.reddit.com/r/example/submit'}, {'name': 'r/example', 'url': 'https://x'},
                      {'name': 'r/ex ample'}]:
            self.invalid({'channel': 'reddit:open-submit', 'payload': wrong,
                          'response': {'ok': True, 'value': {'opened': True}}})

    def test_obs_bridge_channels(self):
        view = {'state': 'recording', 'connected': True, 'port': 4455, 'password_saved': True,
                'obs_version': '32.2.1', 'markers': 2, 'chapter_markers': 'urushi_only',
                'imported': None, 'message': None}
        imported = {'media_id': '3b241101-e2bb-4255-8caf-4136c566a962', 'name': 'obs.mkv',
                    'duration_us': 5000000, 'markers': 2}
        for channel in ['obs:status', 'obs:disconnect', 'obs:start', 'obs:stop', 'obs:pause', 'obs:resume']:
            for value in [view, dict(view, state='off', connected=False, obs_version=None),
                          dict(view, state='ready', imported=imported, message='Done.')]:
                self.valid({'channel': channel, 'response': {'ok': True, 'value': value}})
            self.valid({'channel': channel, 'response': {'ok': False, 'message': 'x'}})
            for wrong in [dict(view, state='idle'), dict(view, password='secret'), dict(view, port=80),
                          dict(view, markers=201), dict(view, chapter_markers='yes'),
                          dict(view, imported=dict(imported, path='C:/x.mkv')),
                          dict(view, imported=dict(imported, media_id='x')), dict(view, message='m' * 301)]:
                self.invalid({'channel': channel, 'response': {'ok': True, 'value': wrong}})
        for good in [{'schema_version': '1.0'}, {'schema_version': '1.0', 'port': 4456},
                     {'schema_version': '1.0', 'password': None, 'remember': True},
                     {'schema_version': '1.0', 'port': 4455, 'password': 'p' * 256, 'remember': False}]:
            self.valid({'channel': 'obs:connect', 'payload': good, 'response': {'ok': True, 'value': view}})
        for wrong in [{}, {'schema_version': '1.0', 'host': '192.168.1.5'}, {'schema_version': '1.0', 'port': 80},
                      {'schema_version': '1.0', 'port': 70000}, {'schema_version': '1.0', 'port': '4455'},
                      {'schema_version': '1.0', 'password': ''}, {'schema_version': '1.0', 'password': 'p' * 257},
                      {'schema_version': '1.0', 'password': 'a\x00b'}, {'schema_version': '1.0', 'remember': 'yes'}]:
            self.invalid({'channel': 'obs:connect', 'payload': wrong, 'response': {'ok': True, 'value': view}})
        for good in [{'schema_version': '1.0'}, {'schema_version': '1.0', 'note': 'Mistake'}]:
            self.valid({'channel': 'obs:mark', 'payload': good, 'response': {'ok': True, 'value': view}})
        for wrong in [{}, {'schema_version': '1.0', 'note': 'x' * 201}, {'schema_version': '1.0', 'time_us': 1}]:
            self.invalid({'channel': 'obs:mark', 'payload': wrong, 'response': {'ok': True, 'value': view}})

    def test_openscreen_recorder_channels(self):
        view = {'state': 'ready', 'installed': True, 'imported': None, 'message': None}
        imported = {'media_id': '3b241101-e2bb-4255-8caf-4136c566a962', 'name': 'recording-1.mp4',
                    'duration_us': 60030000}
        for channel in ['openscreen:status', 'openscreen:stop']:
            for value in [view, dict(view, state='missing', installed=False),
                          dict(view, state='recording'), dict(view, imported=imported, message='Done.')]:
                self.valid({'channel': channel, 'response': {'ok': True, 'value': value}})
            self.valid({'channel': channel, 'response': {'ok': False, 'message': 'x'}})
            for wrong in [dict(view, state='idle'), dict(view, path='C:/x.mp4'),
                          dict(view, imported=dict(imported, path='C:/x.mp4')),
                          dict(view, imported=dict(imported, media_id='x')), dict(view, message='m' * 301)]:
                self.invalid({'channel': channel, 'response': {'ok': True, 'value': wrong}})
        sources = {'displays': [{'index': 0, 'id': 'screen:0:0', 'name': 'Screen 1'}],
                   'windows': [{'id': 'window:1', 'name': 'Editor'}], 'microphones': [{'label': 'Desk mic'}]}
        self.valid({'channel': 'openscreen:sources', 'response': {'ok': True, 'value': sources}})
        self.valid({'channel': 'openscreen:sources', 'response': {'ok': True, 'value': dict(sources, displays=[])}})
        for wrong in [dict(sources, cameras=[]), dict(sources, microphones=[{'label': 'm', 'deviceId': 'd'}]),
                      dict(sources, displays=[{'index': -1, 'id': 'a', 'name': 'b'}])]:
            self.invalid({'channel': 'openscreen:sources', 'response': {'ok': True, 'value': wrong}})
        for good in [{'schema_version': '1.0', 'display': 0}, {'schema_version': '1.0', 'window': 'Editor'},
                     {'schema_version': '1.0', 'display': 1, 'system_audio': True, 'mic_device': 'Desk'}]:
            self.valid({'channel': 'openscreen:start', 'payload': good, 'response': {'ok': True, 'value': view}})
        for wrong in [{}, {'schema_version': '1.0'}, {'schema_version': '1.0', 'display': 0, 'window': 'x'},
                      {'schema_version': '1.0', 'display': 32}, {'schema_version': '1.0', 'display': 0, 'camera': True},
                      {'schema_version': '1.0', 'display': 0, 'camera_device': 'x'},
                      {'schema_version': '1.0', 'display': 0, 'project': 'C:/x.openscreen'},
                      {'schema_version': '1.0', 'display': 0, 'mic_device': ''},
                      {'schema_version': '1.0', 'window': 'a\x00b'}]:
            self.invalid({'channel': 'openscreen:start', 'payload': wrong, 'response': {'ok': True, 'value': view}})

    def test_youtube_upload_channels(self):
        request = {'schema_version': '1.0', 'project_id': 'project-1', 'kind': 'video', 'subject_id': 'project-1'}
        receipt = {'video_id': 'abcDEF123_-', 'url': 'https://youtu.be/abcDEF123_-', 'title': 'Trailer',
                   'privacy': 'private', 'publish_at': None, 'thumbnail_set': True,
                   'uploaded_at': '2026-12-09T10:00:00.000Z', 'file_name': 'Trailer.mp4', 'size_bytes': 1000}
        view = {'state': 'uploading', 'connected': True, 'remembered': False,
                'progress': {'sent': 10, 'total': 100}, 'message': 'Uploading to YouTube.', 'receipt': None}
        done = dict(view, state='done', progress=None, receipt=receipt)
        idle = dict(view, state='not_set_up', connected=False, progress=None, message=None)
        for channel in ['publish:youtube-status', 'publish:youtube-upload', 'publish:youtube-cancel',
                        'publish:youtube-disconnect']:
            for value in [view, done, idle]:
                self.valid({'channel': channel, 'payload': request, 'response': {'ok': True, 'value': value}})
            self.valid({'channel': channel, 'payload': request, 'response': {'ok': False, 'message': 'x'}})
            for wrong in [dict(request, kind='film'), dict(request, project_id='../x'), dict(request, extra=1),
                          dict(request, file='C:/x.mp4')]:
                self.invalid({'channel': channel, 'payload': wrong, 'response': {'ok': True, 'value': idle}})
            for wrong in [dict(view, state='public'), dict(view, token='x'), dict(done, receipt=dict(receipt, url='https://evil.example/x')),
                          dict(view, message='m' * 301)]:
                self.invalid({'channel': channel, 'payload': request, 'response': {'ok': True, 'value': wrong}})
        options = {'privacy': 'unlisted', 'category_id': '28', 'made_for_kids': False,
                   'publish_at': '2026-12-20T10:00:00Z', 'thumbnail': True, 'allow_duplicate': False}
        self.valid({'channel': 'publish:youtube-upload', 'payload': dict(request, options=options),
                    'response': {'ok': True, 'value': view}})
        self.valid({'channel': 'publish:youtube-upload', 'payload': dict(request, options={}),
                    'response': {'ok': True, 'value': view}})
        for wrong in [{'privacy': 'public'}, {'category_id': 'abc'}, {'made_for_kids': 'no'},
                      {'publish_at': 'tomorrow'}, {'path': 'C:/x.mp4'}, {'token': 'x'}]:
            self.invalid({'channel': 'publish:youtube-upload', 'payload': dict(request, options=wrong),
                          'response': {'ok': True, 'value': view}})

    def test_publish_thumbnail_channel(self):
        request = {'schema_version': '1.0', 'project_id': 'project-1', 'kind': 'video',
                   'subject_id': 'project-1', 'jpeg_base64': '/9j/4AAQ'}
        view = {'kit': None, 'folder': 'C:/Videos/Urushi/Trailer/Thumbnails', 'message': 'Thumbnail saved.'}
        self.valid({'channel': 'publish:thumbnail', 'payload': request, 'response': {'ok': True, 'value': view}})
        self.valid({'channel': 'publish:thumbnail', 'payload': request, 'response': {'ok': False, 'message': 'x'}})
        for wrong in [dict(request, kind='short'), dict(request, jpeg_base64=''),
                      dict(request, jpeg_base64='not base64!'), dict(request, extra=1)]:
            self.invalid({'channel': 'publish:thumbnail', 'payload': wrong, 'response': {'ok': True, 'value': view}})

    def test_camera_preview_channel(self):
        request = {'schema_version': '1.0', 'camera_id': 'cam-1'}
        live = {'status': 'live', 'jpeg_base64': '/9j/4AAQ', 'message': None}
        failed = {'status': 'failed', 'jpeg_base64': None, 'message': 'The camera could not be opened.'}
        for value in [live, failed, {'status': 'off', 'jpeg_base64': None, 'message': None}]:
            self.valid({'channel': 'recording:camera-preview', 'payload': request, 'response': {'ok': True, 'value': value}})
        self.valid({'channel': 'recording:camera-preview', 'payload': dict(request, camera_id=None), 'response': {'ok': True, 'value': live}})
        for wrong in [dict(request, camera_id='../x'), dict(request, extra=1), {'schema_version': '1.0'}]:
            self.invalid({'channel': 'recording:camera-preview', 'payload': wrong, 'response': {'ok': True, 'value': live}})
        self.invalid({'channel': 'recording:camera-preview', 'payload': request, 'response': {'ok': True, 'value': dict(live, status='playing')}})

    def test_recording_check_channel(self):
        request = {'schema_version': '1.0', 'display_id': 'display-1', 'microphone_id': 'pulse-1'}
        fmt = {'quality': 'high_quality', 'codec': 'h264'}
        folder = {'path': 'D:\\Recordings', 'is_default': False}
        hour = {'lossless': 684000000000, 'high_quality': 18000000000, 'lean': 9000000000, 'waiting': 1100000000}
        ok = {'status': 'ok', 'free_bytes': 500000000000, 'format': fmt, 'folder': folder, 'bytes_per_minute': 1900000000, 'per_hour_bytes': hour, 'minutes': 120, 'problems': []}
        warn = {'status': 'warn', 'free_bytes': 90000000000, 'format': fmt, 'folder': folder, 'bytes_per_minute': 1900000000, 'per_hour_bytes': hour, 'minutes': 22,
                'problems': [{'severity': 'warn', 'source': 'disk', 'message': 'About 22 minutes of recording fit on this drive. Free some space for a longer recording.'}]}
        unknown = {'status': 'warn', 'free_bytes': None, 'format': {'quality': 'lossless', 'codec': None}, 'folder': dict(folder, is_default=True), 'bytes_per_minute': 1900000000, 'per_hour_bytes': hour, 'minutes': None,
                   'problems': [{'severity': 'warn', 'source': 'disk', 'message': 'The free space on this drive could not be checked.'}]}
        for value in [ok, warn, unknown]:
            self.valid({'channel': 'recording:check', 'payload': request, 'response': {'ok': True, 'value': value}})
        self.valid({'channel': 'recording:check', 'payload': dict(request, camera_id='dshow-video-1', desktop_audio=True), 'response': {'ok': False, 'message': 'x'}})
        for minutes in [15, 30, 60, 120, 180]:
            self.valid({'channel': 'recording:check', 'payload': dict(request, planned_minutes=minutes), 'response': {'ok': True, 'value': ok}})
        self.valid({'channel': 'recording:check', 'payload': request, 'response': {'ok': True, 'value': dict(ok, per_hour_bytes={'lossless': 684000000000, 'high_quality': None, 'lean': None, 'waiting': None})}})
        for wrong in [dict(request, display_id='../x'), dict(request, extra=1), {'schema_version': '1.0'},
                      dict(request, planned_minutes=45), dict(request, planned_minutes='60')]:
            self.invalid({'channel': 'recording:check', 'payload': wrong, 'response': {'ok': True, 'value': ok}})
        for source in ['window', 'format', 'folder']:
            self.valid({'channel': 'recording:check', 'payload': request, 'response': {'ok': True, 'value': dict(warn, problems=[dict(warn['problems'][0], source=source)])}})
        for wrong in [dict(ok, status='fine'), dict(ok, minutes=-1),
                      dict(ok, per_hour_bytes={'lossless': 1}),
                      dict(ok, per_hour_bytes={'lossless': 1, 'high_quality': 1}),
                      dict(ok, per_hour_bytes=dict(hour, high_quality=-1)),
                      {key: value for key, value in ok.items() if key != 'per_hour_bytes'}, dict(ok, path='C:/x'),
                      {key: value for key, value in ok.items() if key != 'format'},
                      {key: value for key, value in ok.items() if key != 'folder'},
                      dict(ok, format={'quality': 'small', 'codec': 'h264'}),
                      dict(ok, format={'quality': 'high_quality', 'codec': 'av1'}),
                      dict(ok, format=dict(fmt, extra=1)),
                      dict(ok, folder=dict(folder, free_bytes=1)),
                      dict(ok, folder={'path': '', 'is_default': True}),
                      dict(warn, problems=[dict(warn['problems'][0], source='network')]),
                      dict(warn, problems=[dict(warn['problems'][0], message='')]),
                      dict(warn, problems=[dict(warn['problems'][0], severity='error')])]:
            self.invalid({'channel': 'recording:check', 'payload': request, 'response': {'ok': True, 'value': wrong}})

    def test_recording_folder_channels_send_no_path_from_the_page(self):
        view = {'path': 'D:\\Recordings', 'is_default': False, 'free_bytes': 500000000000, 'changed': True}
        for channel in ['recording:choose-folder', 'recording:reset-folder']:
            self.valid({'channel': channel, 'response': {'ok': True, 'value': view}})
            self.valid({'channel': channel, 'response': {'ok': True, 'value': dict(view, free_bytes=None, changed=False, is_default=True)}})
            self.valid({'channel': channel, 'response': {'ok': False, 'message': 'That folder cannot be written to. Choose another folder.'}})
            # The page cannot send a folder: there is no payload.
            self.invalid({'channel': channel, 'payload': {'path': 'D:\\Recordings'}, 'response': {'ok': True, 'value': view}})
            self.invalid({'channel': channel, 'payload': {}, 'response': {'ok': True, 'value': view}})
            for wrong in [dict(view, changed='yes'), dict(view, path=''), dict(view, path='D:\\a\u0000b'),
                          dict(view, free_bytes=-1), dict(view, extra=1),
                          {key: value for key, value in view.items() if key != 'changed'}]:
                self.invalid({'channel': channel, 'response': {'ok': True, 'value': wrong}})

    def test_recording_levels_channel(self):
        request = {'schema_version': '1.0', 'microphone_id': 'pulse-1', 'desktop_audio': True}
        live = {'status': 'live', 'peak_db': -18.06, 'rms_db': -21.07, 'clipping': False}
        view = {'microphone': live, 'desktop_audio': dict(live, peak_db=0.0, clipping=True), 'message': None}
        self.valid({'channel': 'recording:levels', 'payload': request, 'response': {'ok': True, 'value': view}})
        self.valid({'channel': 'recording:levels', 'payload': dict(request, microphone_id=None, desktop_audio=False),
                    'response': {'ok': True, 'value': {'microphone': None, 'desktop_audio': None, 'message': None}}})
        starting = {'status': 'starting', 'peak_db': None, 'rms_db': None, 'clipping': False}
        self.valid({'channel': 'recording:levels', 'payload': request, 'response': {'ok': True, 'value': dict(view, microphone=starting, message='The microphone could not be opened.')}})
        for wrong in [dict(request, microphone_id='../x'), dict(request, desktop_audio='yes'), dict(request, extra=1), {'schema_version': '1.0'}]:
            self.invalid({'channel': 'recording:levels', 'payload': wrong, 'response': {'ok': True, 'value': view}})
        for wrong in [dict(view, microphone=dict(live, peak_db=-200)), dict(view, microphone=dict(live, status='playing')),
                      dict(view, microphone=dict(live, clipping='no')), dict(view, microphone=dict(live, device='Mic'))]:
            self.invalid({'channel': 'recording:levels', 'payload': request, 'response': {'ok': True, 'value': wrong}})

    def project_view(self):
        return {
            'id': '11111111-1111-4111-8111-111111111111', 'name': 'Synthetic project',
            'stage': 'record_import', 'revisionId': '22222222-2222-4222-8222-222222222222',
            'draft': {
                'id': 'draft-22222222-2222-4222-8222-222222222222',
                'baseRevisionId': '22222222-2222-4222-8222-222222222222',
                'sequence': 0, 'timelineSha256': 'a' * 64,
                'undoTransactionId': None, 'redoTransactionId': None,
            },
            'source': deepcopy(self.summary),
            'timeline': {'id': '33333333-3333-4333-8333-333333333333', 'durationUs': 1001000,
                         'frameRate': {'numerator': 30000, 'denominator': 1001}},
        }

    def project_exchange(self, channel, view=None):
        view = self.project_view() if view is None else view
        result = {'channel': 'projects:' + channel,
                  'response': {'ok': True, 'value': [view] if channel == 'list' else view}}
        if channel != 'list':
            result['payload'] = {'id': view['source']['id'] if channel == 'create' else view['id']}
            if channel == 'navigate':
                result['payload']['stage'] = view['stage']
        return result

    def test_project_channels_success_errors_and_six_stages(self):
        for channel in ['list', 'create', 'open', 'navigate']:
            exchange = self.project_exchange(channel)
            self.valid(exchange)
            exchange['response'] = {'ok': False, 'message': 'Project could not be opened.'}
            self.valid(exchange)
        self.valid({'channel': 'projects:list', 'response': {'ok': True, 'value': []}})
        for stage in ['record_import', 'auto_edit', 'edit', 'clips', 'export', 'done']:
            view = self.project_view()
            view['stage'] = stage
            self.valid(self.project_exchange('navigate', view))

    def test_project_requests_require_exact_ids_and_no_paths(self):
        for channel in ['create', 'open', 'navigate']:
            for payload in [None, {}, {'id': '../private/project'}, {'path': '/private/project.json'}]:
                exchange = self.project_exchange(channel)
                exchange['payload'] = payload
                self.invalid(exchange)
            for key in ['path', 'projectRoot', 'originalPath']:
                exchange = self.project_exchange(channel)
                exchange['payload'][key] = '/private/project'
                self.invalid(exchange)
            exchange = self.project_exchange(channel)
            del exchange['payload']
            self.invalid(exchange)
        for payload in [None, {}, {'id': self.project_view()['id']}]:
            exchange = self.project_exchange('list')
            exchange['payload'] = payload
            self.invalid(exchange)
        for stage in ['home', 'qa', 'complete', 'review', 'delete', None, 0]:
            exchange = self.project_exchange('navigate')
            exchange['payload']['stage'] = stage
            self.invalid(exchange)

    def test_project_view_is_path_free_bounded_and_strict(self):
        for key in ['originalPath', 'managedPath', 'projectRoot', 'source_probe']:
            view = self.project_view()
            view[key] = '/private/source'
            self.invalid(self.project_exchange('open', view))
        for name in ['/private/video', 'C:\\private\\video', 'bad\x00name', '', 'x' * 161]:
            view = self.project_view()
            view['name'] = name
            self.invalid(self.project_exchange('open', view))
        for bad in [0, -1, 0.5, 9007199254740992, '30000', True, None]:
            for key in ['numerator', 'denominator']:
                view = self.project_view()
                view['timeline']['frameRate'][key] = bad
                self.invalid(self.project_exchange('open', view))
            view = self.project_view()
            view['timeline']['durationUs'] = bad
            self.invalid(self.project_exchange('open', view))
        for location in ['source', 'timeline']:
            view = self.project_view()
            view[location]['path'] = '/private/source'
            self.invalid(self.project_exchange('open', view))
        view = self.project_view()
        self.invalid({'channel': 'projects:list', 'response': {'ok': True, 'value': [view, view]}})
        listing = next(branch for branch in self.schema['oneOf'] if branch['properties']['channel'].get('const') == 'projects:list')
        self.assertEqual(listing['properties']['response']['oneOf'][1]['properties']['value']['maxItems'], 1000)
        self.invalid({'channel': 'projects:delete', 'payload': {'id': view['id']}, 'response': {'ok': True, 'value': view}})

    def test_project_view_carries_recording_markers_by_source(self):
        view = self.project_view()
        marker = {'sourceId': view['source']['id'], 'timeUs': 12_500_000, 'note': 'Cut this mistake'}
        for markers in [[marker], [marker, dict(marker, timeUs=0, note=None)], []]:
            self.valid(self.project_exchange('open', dict(view, markers=markers)))
        for wrong in [dict(marker, timeUs=-1), dict(marker, timeUs=1.5), dict(marker, note=''), dict(marker, note=' padded '),
                      dict(marker, note='x' * 201), dict(marker, sourceId='source-1'), dict(marker, path='/x'),
                      {'sourceId': marker['sourceId'], 'timeUs': 1}]:
            self.invalid(self.project_exchange('open', dict(view, markers=[wrong])))
        self.invalid(self.project_exchange('open', dict(view, markers=[marker] * 401)))

    def test_project_frame_and_draft_event_are_head_bound_and_path_free(self):
        view = self.project_view()
        draft = {
            'projectId': view['id'],
            'draft': deepcopy(view['draft']),
            'timeline': deepcopy(view['timeline']),
        }
        request = {
            'projectId': view['id'],
            'draftId': view['draft']['id'],
            'baseRevisionId': view['revisionId'],
            'expectedSequence': 0,
            'expectedTimelineSha256': 'a' * 64,
            'timelineTimeUs': 0,
        }
        ready = {
            'status': 'ready',
            'projectId': view['id'],
            'draftId': view['draft']['id'],
            'baseRevisionId': view['revisionId'],
            'draftSequence': 0,
            'timelineSha256': 'a' * 64,
            'timelineTimeUs': 0,
            'frame': self.frame['response']['value'],
        }
        self.valid({'channel': 'projects:frame', 'payload': request,
                    'response': {'ok': True, 'value': ready}})
        self.valid({'channel': 'projects:frame', 'payload': request,
                    'response': {'ok': True, 'value': {'status': 'stale', 'draft': draft}}})
        self.valid({'channel': 'projects:draft-changed',
                    'event': {'ok': True, 'value': draft}})
        self.valid({'channel': 'projects:draft-changed',
                    'event': {'ok': False, 'message': 'Reopen the project.'}})
        for key, bad in [('expectedSequence', -1),
                         ('expectedTimelineSha256', 'bad'),
                         ('timelineTimeUs', 0.5)]:
            changed = deepcopy(request)
            changed[key] = bad
            self.invalid({'channel': 'projects:frame', 'payload': changed,
                          'response': {'ok': True, 'value': ready}})
        for leaked in ('path', 'sourceId', 'sourceTimeUs', 'threadId'):
            changed = deepcopy(request)
            changed[leaked] = '/private/source'
            self.invalid({'channel': 'projects:frame', 'payload': changed,
                          'response': {'ok': True, 'value': ready}})
        changed = deepcopy(draft)
        changed['draft']['baseRevisionId'] = 'bad'
        self.invalid({'channel': 'projects:draft-changed',
                      'event': {'ok': True, 'value': changed}})


    def test_codex_settings_channels_reject_credentials_urls_and_arbitrary_requests(self):
        fixture = json.loads((ROOT / 'docs/contracts/codex-settings-example.json').read_text(encoding='utf-8'))
        self.valid(fixture)
        for channel in ('codex:get', 'codex:reconnect', 'codex:login', 'codex:cancel-login', 'codex:logout'):
            exchange = dict(fixture, channel=channel)
            self.valid(exchange)
            self.invalid(dict(exchange, payload={'type': 'apiKey', 'apiKey': 'PRIVATE'}))
        for key in ('authUrl', 'loginId', 'email', 'token', 'path'):
            bad = json.loads(json.dumps(fixture))
            bad['response']['value'][key] = 'PRIVATE'
            self.invalid(bad)
        selection = dict(fixture, channel='codex:select', payload={'modelId': 'runtime-model', 'reasoning': 'runtime-effort'})
        self.valid(selection)
        selection['payload']['command'] = 'unsafe'
        self.invalid(selection)

    def test_project_rename_and_delete_are_path_free_and_bounded(self):
        view = self.project_view()
        project_id = view['id']
        renamed = deepcopy(view)
        renamed['name'] = 'Weekly update'
        self.valid({'channel': 'projects:rename', 'payload': {'id': project_id, 'name': 'Weekly update'},
                    'response': {'ok': True, 'value': renamed}})
        self.valid({'channel': 'projects:rename', 'payload': {'id': project_id, 'name': 'x' * 160},
                    'response': {'ok': False, 'message': 'The project could not be renamed.'}})
        for name in ['', ' lead', 'trail ', 'a/b', 'a\\b', 'line\nbreak', 'x' * 161, None, 7]:
            self.invalid({'channel': 'projects:rename', 'payload': {'id': project_id, 'name': name},
                          'response': {'ok': True, 'value': renamed}})
        for payload in [{'id': project_id}, {'id': '../project', 'name': 'A'},
                        {'id': project_id, 'name': 'A', 'path': '/private/project'}]:
            self.invalid({'channel': 'projects:rename', 'payload': payload,
                          'response': {'ok': True, 'value': renamed}})
        self.valid({'channel': 'projects:delete', 'payload': {'id': project_id},
                    'response': {'ok': True, 'value': None}})
        self.valid({'channel': 'projects:delete', 'payload': {'id': project_id},
                    'response': {'ok': False, 'message': 'Close the project before deleting it.'}})
        for payload in [{}, {'id': '../project'}, {'id': project_id, 'path': '/private/project'}, None]:
            self.invalid({'channel': 'projects:delete', 'payload': payload,
                          'response': {'ok': True, 'value': None}})
        self.invalid({'channel': 'projects:delete', 'payload': {'id': project_id},
                      'response': {'ok': True, 'value': view}})

    def test_project_relink_channels_carry_names_and_ids_only(self):
        project_id = '11111111-1111-4111-8111-111111111111'
        source_id = '22222222-2222-4222-8222-222222222222'
        issue = {'id': project_id, 'name': 'Tutorial',
                 'sources': [{'id': source_id, 'name': 'part-1.mp4', 'state': 'missing', 'sizeBytes': 1234}]}
        for items in [[], [issue]]:
            self.valid({'channel': 'projects:source-issues', 'response': {'ok': True, 'value': items}})
        self.valid({'channel': 'projects:source-issues', 'response': {'ok': False, 'message': 'x'}})
        for bad in [{**issue, 'path': '/private/part-1.mp4'}, {**issue, 'sources': []},
                    {**issue, 'sources': [{**issue['sources'][0], 'state': 'ok'}]},
                    {**issue, 'sources': [{**issue['sources'][0], 'name': '/private/part-1.mp4'}]},
                    {**issue, 'sources': [{**issue['sources'][0], 'path': '/private/part-1.mp4'}]}]:
            self.invalid({'channel': 'projects:source-issues', 'response': {'ok': True, 'value': [bad]}})
        for result in ['relinked', 'cancelled', 'not_found']:
            self.valid({'channel': 'projects:relink', 'payload': {'id': project_id, 'sourceId': source_id},
                        'response': {'ok': True, 'value': result}})
        self.valid({'channel': 'projects:relink', 'payload': {'id': project_id, 'sourceId': source_id, 'search': 'folder'},
                    'response': {'ok': True, 'value': 'not_found'}})
        self.invalid({'channel': 'projects:relink', 'payload': {'id': project_id, 'sourceId': source_id, 'search': '/private'},
                      'response': {'ok': True, 'value': 'not_found'}})
        self.valid({'channel': 'projects:relink', 'payload': {'id': project_id, 'sourceId': source_id},
                    'response': {'ok': False, 'message': 'That file is not the video this project was made from.'}})
        for payload in [{'id': project_id}, {'id': project_id, 'sourceId': '/private/part-1.mp4'},
                        {'id': project_id, 'sourceId': source_id, 'path': '/private/part-1.mp4'}, None]:
            self.invalid({'channel': 'projects:relink', 'payload': payload,
                          'response': {'ok': True, 'value': 'relinked'}})
        self.invalid({'channel': 'projects:relink', 'payload': {'id': project_id, 'sourceId': source_id},
                      'response': {'ok': True, 'value': 'found'}})

    def test_project_close_and_codex_conversation_channels_are_explicit(self):
        project_id = '11111111-1111-4111-8111-111111111111'
        self.valid({
            'channel': 'projects:close',
            'payload': {'id': project_id},
            'response': {'ok': True, 'value': None},
        })
        thread = json.loads(
            (ROOT / 'docs/examples/codex_thread_view.example.json').read_text(encoding='utf-8')
        )
        request = {'schema_version': '1.0', 'project_id': 'project-1'}
        for channel in ('codex-thread:get', 'codex-thread:open', 'codex-thread:interrupt'):
            self.valid({
                'channel': channel,
                'payload': request,
                'response': {'ok': True, 'value': thread},
            })
        retryable_thread = deepcopy(thread)
        retryable_thread['retryable'] = True
        self.valid({
            'channel': 'codex-thread:get',
            'payload': request,
            'response': {'ok': True, 'value': retryable_thread},
        })
        running_retry = deepcopy(retryable_thread)
        running_retry['status'] = 'running'
        self.invalid({
            'channel': 'codex-thread:get',
            'payload': request,
            'response': {'ok': True, 'value': running_retry},
        })
        no_prompt_retry = deepcopy(retryable_thread)
        no_prompt_retry['messages'] = []
        self.invalid({
            'channel': 'codex-thread:get',
            'payload': request,
            'response': {'ok': True, 'value': no_prompt_retry},
        })
        self.valid({
            'channel': 'codex-thread:send',
            'payload': dict(request, text='Trim the false start.'),
            'response': {'ok': True, 'value': thread},
        })
        for key in ('path', 'threadId', 'command', 'token'):
            bad = dict(request, **{key: 'PRIVATE'})
            self.invalid({
                'channel': 'codex-thread:open',
                'payload': bad,
                'response': {'ok': True, 'value': thread},
            })
        leaked = deepcopy(thread)
        leaked['messages'][1]['path'] = '/private/project'
        self.invalid({
            'channel': 'codex-thread:get',
            'payload': request,
            'response': {'ok': True, 'value': leaked},
        })

    def test_manual_restore_range_uses_one_exact_path_free_source_interval(self):
        restore = json.loads(
            (ROOT / 'docs/examples/desktop_ipc_manual_restore_range.example.json').read_text(encoding='utf-8')
        )
        self.valid(restore)
        for key, value in [
            ('path', 'C:/private/source.mkv'),
            ('sourceId', '../private'),
            ('sourceStartUs', -1),
            ('sourceEndUs', 1.5),
        ]:
            bad = deepcopy(restore)
            bad['payload'][key] = value
            self.invalid(bad)

    def test_edit_summary_channels_carry_plain_rows_and_no_paths(self):
        summary = json.loads(
            (ROOT / 'docs/examples/desktop_ipc_edit_summary.example.json').read_text(encoding='utf-8')
        )
        self.valid(summary)
        for kind in ['everything', 'Zooms', None]:
            bad = deepcopy(summary)
            bad['response']['value']['rows'][0]['kind'] = kind
            self.invalid(bad)
        leaked = deepcopy(summary)
        leaked['response']['value']['rows'][0]['path'] = 'C:/private/source.mkv'
        self.invalid(leaked)
        bad_payload = deepcopy(summary)
        bad_payload['payload']['path'] = 'C:/private/source.mkv'
        self.invalid(bad_payload)
        put_back = deepcopy(summary)
        put_back['response']['value']['putBack'] = {'kind': 'zooms', 'label': '5 zooms removed'}
        self.valid(put_back)
        undo = {
            'channel': 'edit-summary:undo',
            'payload': {'schema_version': '1.0', 'project_id': summary['payload']['project_id'], 'kind': 'zooms'},
            'response': {'ok': False, 'message': 'That change is already gone.'},
        }
        self.valid(undo)
        undo['payload']['kind'] = 'all'
        self.invalid(undo)
        put = {
            'channel': 'edit-summary:put-back',
            'payload': {'schema_version': '1.0', 'project_id': summary['payload']['project_id']},
            'response': {'ok': False, 'message': 'The edit changed. Try again.'},
        }
        self.valid(put)
        put['payload']['kind'] = 'zooms'
        self.invalid(put)

    def test_draft_integrity_channel_returns_only_a_path_free_draft_head(self):
        integrity = json.loads(
            (ROOT / 'docs/examples/desktop_ipc_integrity_check.example.json').read_text(encoding='utf-8')
        )
        self.valid(integrity)
        leaked = deepcopy(integrity)
        leaked['response']['value']['draft']['sourcePath'] = 'C:/private/source.mkv'
        self.invalid(leaked)
        bad_payload = deepcopy(integrity)
        bad_payload['payload']['path'] = 'C:/private/source.mkv'
        self.invalid(bad_payload)
        bad_checkpoint = deepcopy(integrity)
        bad_checkpoint['response']['value']['structuralCheckpointRecorded'] = 'yes'
        self.invalid(bad_checkpoint)

    def test_magic_wand_channels_carry_counts_only(self):
        example = json.loads(
            (ROOT / 'docs/examples/desktop_ipc_magic_wand.example.json').read_text(encoding='utf-8')
        )
        self.valid(example)
        for key, value in [('ranges', [[0, 1]]), ('transcript', 'and so my fellow')]:
            leaked = deepcopy(example)
            leaked['response']['value'][key] = value
            self.invalid(leaked)
        raw = deepcopy(example)
        raw['response']['value']['message'] = 'TypeError: cannot read'
        self.invalid(raw)
        for provider in ['claude', 'codex', 'deepseek', 'openai', 'gemini']:
            self.valid({'channel': 'magic:start',
                        'payload': {'schema_version': '1.0', 'project_id': 'project-1', 'preset': 'tight',
                                    'provider': provider},
                        'response': {'ok': True, 'value': example['response']['value']}})
        self.invalid({'channel': 'magic:start',
                      'payload': {'schema_version': '1.0', 'project_id': 'project-1', 'preset': 'extreme',
                                  'provider': 'claude'},
                      'response': {'ok': True, 'value': example['response']['value']}})
        # The chosen connection is required and must be one the app offers.
        for payload in [
            {'schema_version': '1.0', 'project_id': 'project-1', 'preset': 'tight'},
            {'schema_version': '1.0', 'project_id': 'project-1', 'preset': 'tight', 'provider': 'astra'},
            {'schema_version': '1.0', 'project_id': 'project-1', 'preset': 'tight', 'provider': 'claude',
             'apiKey': 'sk-test'},
        ]:
            self.invalid({'channel': 'magic:start', 'payload': payload,
                          'response': {'ok': True, 'value': example['response']['value']}})
        # A skipped story edit explains how to fix it, in one of the fixed messages.
        skipped = deepcopy(example)
        skipped['response']['value']['message'] = (
            'The story edit was skipped. Claude Code is too old (2.1.302 or newer is needed): install the latest from claude.com/claude-code, '
            'choose Check again in Settings, then run the rough cut again.')
        self.valid(skipped)

    def test_export_channels_expose_file_names_only(self):
        example = json.loads(
            (ROOT / 'docs/examples/desktop_ipc_export.example.json').read_text(encoding='utf-8')
        )
        self.valid(example)
        for name in ['/home/user/Talk.mkv', 'C:\\Videos\\Talk.mkv', 'Talk.mov']:
            leaked = deepcopy(example)
            leaked['response']['value']['result']['fileName'] = name
            self.invalid(leaked)
        extra = deepcopy(example)
        extra['response']['value']['outputPath'] = '/home/user/Talk.mkv'
        self.invalid(extra)
        raw = deepcopy(example)
        raw['response']['value']['message'] = 'ffmpeg exited with code 1'
        self.invalid(raw)
        running = deepcopy(example)
        running['response']['value'].update(status='running', phase='rendering', fraction=0.25, result=None)
        self.valid(running)
        running['response']['value']['fraction'] = 1.5
        self.invalid(running)
        start = {'schema_version': '1.0', 'project_id': 'project-1', 'profile': 'smaller_mp4',
                 'loudness': 'project', 'shorts': None}
        self.valid({'channel': 'export:start', 'payload': start,
                    'response': {'ok': True, 'value': running['response']['value'] | {'fraction': 0.0}}})
        for profile in ['lossless_master', 'youtube_1080p', 'youtube_1440p', 'youtube_4k']:
            for loudness in ['project', '-16', '-14']:
                self.valid({'channel': 'export:start', 'payload': start | {'profile': profile, 'loudness': loudness},
                            'response': {'ok': True, 'value': running['response']['value'] | {'fraction': 0.0}}})
        clips = {'format': 'vertical', 'framing': 'fit', 'position': 0.5, 'captions': True, 'title': False, 'speed': 1}
        queued = deepcopy(running['response']['value'])
        queued.update(profile='youtube_1080p', fraction=0.5, queue=[
            {'kind': 'video', 'label': 'Video', 'state': 'done', 'fraction': None, 'fileName': 'Talk YouTube 1080p.mp4'},
            {'kind': 'short', 'label': 'A clip', 'state': 'running', 'fraction': 0.5, 'fileName': None},
            {'kind': 'short', 'label': 'Another', 'state': 'waiting', 'fraction': None, 'fileName': None}])
        self.valid({'channel': 'export:start', 'payload': start | {'shorts': clips},
                    'response': {'ok': True, 'value': queued}})
        for bad in [start | {'profile': 'prores'}, start | {'loudness': '-23'}, start | {'shorts': True},
                    start | {'shorts': clips | {'speed': 3}}, start | {'shorts': clips | {'path': '/tmp'}},
                    {key: value for key, value in start.items() if key != 'loudness'},
                    start | {'path': '/tmp/out.mp4'}]:
            self.invalid({'channel': 'export:start', 'payload': bad,
                          'response': {'ok': True, 'value': example['response']['value']}})
        leaked = deepcopy(queued)
        leaked['queue'][0]['fileName'] = '/tmp/Talk.mp4'
        self.invalid({'channel': 'export:get', 'payload': {'schema_version': '1.0', 'project_id': 'project-1'},
                      'response': {'ok': True, 'value': leaked}})
        self.invalid({'channel': 'export:start',
                      'payload': {'schema_version': '1.0', 'project_id': 'project-1',
                                  'profile': 'lossless_master', 'path': '/tmp/out.mkv'},
                      'response': {'ok': True, 'value': example['response']['value']}})
        self.valid({'channel': 'export:reveal', 'payload': {'schema_version': '1.0', 'project_id': 'project-1'},
                    'response': {'ok': True, 'value': None}})

    def test_render_queue_channels(self):
        request = {'schema_version': '1.0'}
        start = {'schema_version': '1.0', 'project_id': 'project-1', 'profile': 'youtube_1080p',
                 'loudness': '-14', 'shorts': None}
        job = {'id': 'rq-0123456789abcdef0123', 'projectId': 'project-1', 'label': 'My video',
               'profile': 'youtube_1080p', 'loudness': '-14', 'withClips': False, 'state': 'running',
               'phase': 'rendering', 'fraction': 0.4, 'fileName': None, 'folderName': 'Videos', 'message': None}
        done = job | {'id': 'rq-0123456789abcdef0124', 'state': 'done', 'phase': None, 'fraction': None,
                      'fileName': 'My video YouTube 1080p.mp4'}
        interrupted = done | {'id': 'rq-0123456789abcdef0125', 'state': 'interrupted', 'fileName': None,
                              'message': 'The app closed before this export finished. Add it to the queue again to retry.'}
        view = {'jobs': [done, interrupted, job]}
        ok = {'ok': True, 'value': view}
        for channel in ['render-queue:get', 'render-queue:cancel-all', 'render-queue:clear']:
            self.valid({'channel': channel, 'payload': request, 'response': ok})
            self.invalid({'channel': channel, 'payload': request | {'path': '/tmp'}, 'response': ok})
        self.valid({'channel': 'render-queue:enqueue',
                    'payload': request | {'jobs': [start, start | {'profile': 'youtube_4k'}]}, 'response': ok})
        for bad in [request | {'jobs': []}, request | {'jobs': [start] * 17},
                    request | {'jobs': [start | {'path': '/tmp/x.mp4'}]},
                    request | {'jobs': [start | {'profile': 'prores'}]}, request]:
            self.invalid({'channel': 'render-queue:enqueue', 'payload': bad, 'response': ok})
        self.valid({'channel': 'render-queue:cancel', 'payload': request | {'job_id': 'rq-0123456789abcdef0123'},
                    'response': ok})
        self.invalid({'channel': 'render-queue:cancel', 'payload': request | {'job_id': '../x'}, 'response': ok})
        self.valid({'channel': 'render-queue:reveal', 'payload': request | {'job_id': 'rq-0123456789abcdef0123'},
                    'response': ok})
        for leaked in [done | {'fileName': '/tmp/out.mp4'}, done | {'folderName': 'C:\Videos'},
                       done | {'path': '/tmp'}, job | {'state': 'bogus'}]:
            self.invalid({'channel': 'render-queue:get', 'payload': request, 'response': {'ok': True, 'value': {'jobs': [leaked]}}})

    def test_finish_channels_are_private_only_and_carry_no_path(self):
        base = {'schema_version': '1.0', 'project_id': 'project-1'}
        start = base | {'presets': ['youtube_1080p', 'youtube_4k'], 'include_shorts': True}
        run = base | {'run_id': 'fn-0123456789abcdef0123'}
        stages = [{'id': i, 'status': 'done', 'note': None} for i in ['export', 'text', 'thumbnail', 'shorts', 'upload']]
        view = {'run_id': 'fn-0123456789abcdef0123', 'project_id': 'project-1', 'state': 'awaiting_approval',
                'stage': None, 'progress': 1, 'stages': stages, 'presets': ['youtube_1080p'],
                'include_shorts': False, 'privacy': 'private', 'upload': None,
                'message': 'Everything is ready. Approve to upload the video to YouTube as private.'}
        uploaded = view | {'state': 'done', 'upload': {'state': 'done', 'progress': None, 'url': 'https://youtu.be/abcDEF123_-'}}
        ok = {'ok': True, 'value': view}
        self.valid({'channel': 'finish:start', 'payload': start, 'response': ok})
        self.valid({'channel': 'finish:start', 'payload': start, 'response': {'ok': False, 'message': 'x'}})
        for bad in [start | {'privacy': 'public'}, start | {'path': 'C:/x'}, start | {'presets': []},
                    start | {'presets': ['lossless_master']}, start | {'presets': ['youtube_4k', 'youtube_4k']},
                    start | {'include_shorts': 'yes'}]:
            self.invalid({'channel': 'finish:start', 'payload': bad, 'response': ok})
        self.valid({'channel': 'finish:get', 'payload': base, 'response': {'ok': True, 'value': None}})
        self.valid({'channel': 'finish:get', 'payload': base, 'response': {'ok': True, 'value': uploaded}})
        for channel in ['finish:approve', 'finish:cancel']:
            self.valid({'channel': channel, 'payload': run, 'response': ok})
            self.invalid({'channel': channel, 'payload': base, 'response': ok})
            self.invalid({'channel': channel, 'payload': run | {'privacy': 'public'}, 'response': ok})
        for leaked in [view | {'privacy': 'public'}, view | {'path': 'C:/Videos/x.mp4'},
                       view | {'state': 'live'}, view | {'stages': stages[:4]},
                       view | {'upload': {'state': 'done', 'progress': None, 'url': 'http://example.com/x'}},
                       view | {'message': 'x' * 301}]:
            self.invalid({'channel': 'finish:get', 'payload': base, 'response': {'ok': True, 'value': leaked}})

    def test_claude_channels_expose_no_credentials_paths_or_prices(self):
        thread = json.loads(
            (ROOT / 'docs/examples/desktop_ipc_claude.example.json').read_text(encoding='utf-8')
        )
        self.valid(thread)
        for key, value in [('token', 'sk-ant-secret'), ('sessionId', '11111111-2222-4333-8444-555555555555')]:
            leaked = deepcopy(thread)
            leaked['response']['value'][key] = value
            self.invalid(leaked)
        raw = deepcopy(thread)
        raw['response']['value']['message'] = 'Not logged in · Please run /login'
        self.invalid(raw)
        ready = deepcopy(thread)
        ready['response']['value']['status'] = 'ready'
        self.invalid(ready)
        bad_payload = deepcopy(thread)
        bad_payload['payload']['cwd'] = '/home/user/project'
        self.invalid(bad_payload)
        signed_in = {
            'status': 'signed_in',
            'version': '2.1.285',
            'account': {'billing': 'subscription', 'plan': 'max'},
            'models': [{'value': 'default', 'label': 'Default (recommended)', 'detail': 'Opus 5.5', 'efforts': ['high']}],
            'selection': {'model': 'default', 'effort': None},
            'roughCutSelection': {'model': 'haiku', 'effort': None},
            'message': None,
        }
        self.valid({'channel': 'claude:get', 'response': {'ok': True, 'value': signed_in}})
        self.valid({'channel': 'claude:select', 'payload': {'model': 'sonnet', 'effort': 'high'},
                    'response': {'ok': True, 'value': signed_in}})
        self.valid({'channel': 'claude:select-rough-cut', 'payload': {'model': 'haiku', 'effort': None},
                    'response': {'ok': True, 'value': signed_in}})
        missing = deepcopy(signed_in)
        del missing['roughCutSelection']
        self.invalid({'channel': 'claude:get', 'response': {'ok': True, 'value': missing}})
        self.valid({'channel': 'claude:install-guide', 'response': {'ok': True, 'value': None}})
        for key, value in [('email', 'person@example.com'), ('executable', '/usr/bin/claude')]:
            leaked = deepcopy(signed_in)
            leaked[key] = value
            self.invalid({'channel': 'claude:get', 'response': {'ok': True, 'value': leaked}})
        priced = deepcopy(signed_in)
        priced['models'][0]['detail'] = 'Opus 5.5 · $4/$20 per Mtok'
        self.invalid({'channel': 'claude:get', 'response': {'ok': True, 'value': priced}})
        signed_out = dict(signed_in, status='signed_out')
        self.invalid({'channel': 'claude:get', 'response': {'ok': True, 'value': signed_out}})
        signed_out.update(account=None, models=[], selection=None, roughCutSelection=None)
        self.valid({'channel': 'claude:get', 'response': {'ok': True, 'value': signed_out}})
        self.invalid({'channel': 'claude:sign-in', 'payload': {'code': '1234'},
                      'response': {'ok': True, 'value': signed_out}})
        self.invalid({'channel': 'claude:select', 'payload': {'model': 'default', 'effort': 'ultra'},
                      'response': {'ok': True, 'value': signed_in}})

    def test_sound_layers_are_path_free_and_bounded(self):
        request = {'schema_version': '1.0', 'project_id': 'project-1'}
        layer = {'sound_id': 'sound-1', 'name': 'Theme', 'kind': 'music', 'file_name': 'theme',
                 'asset_id': 'asset-1', 'asset_start_us': 0, 'fade_in_us': 1000000, 'fade_out_us': 2000000,
                 'gain_db': -18, 'duck_db': 12, 'loop': True, 'timeline_range': {'start_us': 0, 'end_us': 9000000}}
        view = dict(request, layers=[layer, dict(layer, sound_id='sound-2', kind='effect', timeline_range=None)])
        calls = [('sounds:get', request),
                 ('sounds:add', dict(request, kind='effect', start_us=2500000)),
                 ('sounds:update', dict(request, sound_id='sound-1', gain_db=-24, duck_db=0)),
                 ('sounds:remove', dict(request, sound_id='sound-1'))]
        for channel, payload in calls:
            self.valid({'channel': channel, 'payload': payload, 'response': {'ok': True, 'value': view}})
            self.valid({'channel': channel, 'payload': payload, 'response': {'ok': False, 'message': 'Open this project first.'}})
        for wrong in [dict(request, kind='ambience', start_us=0), dict(request, kind='music', start_us=-1),
                      dict(request, kind='music', start_us=0, path='/music/x.mp3'),
                      dict(request, sound_id='sound-1', gain_db=40, duck_db=0),
                      dict(request, sound_id='sound-1', gain_db=-6, duck_db=31),
                      dict(request, sound_id='../x')]:
            self.invalid({'channel': 'sounds:add', 'payload': wrong, 'response': {'ok': True, 'value': view}})
        for bad in [dict(view, layers=[dict(layer, path='/music/theme.mp3')]),
                    dict(view, layers=[dict(layer, gain_db=-6.5)]),
                    dict(view, layers=[dict(layer, kind='ambience')]),
                    dict(view, layers=[dict(layer, timeline_range={'start_us': 5, 'end_us': 5, 'x': 1})])]:
            self.invalid({'channel': 'sounds:get', 'payload': request, 'response': {'ok': True, 'value': bad}})

    def test_waveform_peaks_are_path_free_and_match_their_count(self):
        request = {'schema_version': '1.0', 'project_id': 'project-1', 'source_id': 'source-1'}
        peaks = 'AAECAwQF'
        view = dict(request, peaks_per_second=100, count=3, peaks=peaks)
        self.valid({'channel': 'waveform:get', 'payload': request, 'response': {'ok': True, 'value': view}})
        self.valid({'channel': 'waveform:get', 'payload': request,
                    'response': {'ok': True, 'value': dict(view, count=0, peaks='')}})
        self.valid({'channel': 'waveform:get', 'payload': request,
                    'response': {'ok': False, 'message': 'Open this project first.'}})
        for bad in [dict(request, path='/x.wav'), dict(request, source_id='../x'),
                    {'schema_version': '1.0', 'project_id': 'project-1'}]:
            self.invalid({'channel': 'waveform:get', 'payload': bad, 'response': {'ok': True, 'value': view}})
        for bad in [dict(view, peaks_per_second=50), dict(view, peaks='not base64!'),
                    dict(view, count=-1), dict(view, path='/x'), dict(view, count=1441000)]:
            self.invalid({'channel': 'waveform:get', 'payload': request, 'response': {'ok': True, 'value': bad}})

if __name__ == '__main__':
    unittest.main()
