# VIGI Two Way Audio for Scrypted

Adds TP-Link VIGI two-way audio, motion events, speaker volume, and detection controls to VIGI cameras that are already in Scrypted.

This plugin does not discover cameras, import cameras, or provide video streaming. Use Scrypted's ONVIF or RTSP plugin for video first. After the camera is working in Scrypted, enable the mixins on that camera:

- `VIGI Two Way Audio` adds the `Intercom` interface.
- `VIGI Camera Controls` adds motion events, tamper events, smart detections, speaker and microphone volume, and the camera detection switches.

There is no `Add Camera` button in this plugin. That is expected. The camera comes from ONVIF or RTSP.

## Requirements

- A TP-Link VIGI camera already added to Scrypted through ONVIF or RTSP.
- Working local video in Scrypted before this plugin is enabled.
- The camera's local `admin` account credentials.
- Local network access from Scrypted to the camera's VIGI stream service, normally port `8800`.
- For camera controls and motion events, OpenAPI enabled on the camera and local access to the OpenAPI control port, normally `20443`.

VIGI talkback is currently known to require the camera's `admin` account. A non-admin ONVIF or RTSP account may work for video, but it will usually not work for two-way audio.

## Installation

In Scrypted:

1. Open `Plugins`.
2. Click `Install Plugin`.
3. Search for or paste `@metalbiker/scrypted-vigi`.
4. Install `VIGI Two Way Audio`.

## Talkback behavior

The official VIGI OpenAPI talk command accepts `aec` (full-duplex with echo cancellation) and `half_duplex`. This plugin uses the camera's local stream service on port `8800` and sends G.711 A-law audio as MPEG-TS.

- Incoming Scrypted audio is converted to 8 kHz mono PCMA and reassembled into 512-sample / 64 ms frames by default. A 1024-sample / 128 ms option is also available.
- Audio is paced on an absolute schedule. Missed slots are skipped instead of sending a catch-up burst.
- MPEG-TS continuity counters, 90 kHz PTS, MPEG-2 PSI CRC, and stuffing are preserved across PES packets.
- The camera socket uses `TCP_NODELAY`, writes each multipart message together, and honors backpressure. Queued live audio is bounded to about one second; old whole frames are dropped if the connection stalls.
- Stopping talkback releases the microphone immediately, then plays the newest buffered frame and a short silence tail so the last syllable is not clipped.
- Digest authentication keeps the challenge and the authenticated request on the same TCP connection, which some firmware requires.
- Talk start and stop are serialized so closely spaced HomeKit or Scrypted calls cannot overlap camera sessions.
- The configured `Channel` is sent for non-zero NVR or multi-channel talkback. Channel `0` is omitted, which is the standalone-camera default.

## Recommended Setup

1. Add the VIGI camera to Scrypted using the ONVIF plugin or RTSP plugin.
2. Use the camera's `admin` username and password when adding it, if possible.
3. Confirm the camera live view works in Scrypted.
4. Open the camera in Scrypted.
5. Open `Extensions` or `Mixins`.
6. Enable `VIGI Two Way Audio`.
7. Open the `VIGI Two Way Audio` settings on that camera.
8. Leave `Host`, `Username`, and `Admin Password` blank if the detected values look correct.
9. Leave `Port` as `8800` unless your camera is behind a custom port mapping.
10. Leave `Channel` as `0` for most standalone VIGI cameras.
11. Leave `Talk Mode` as `aec` unless echo or one-way talkback works better as `half_duplex`.
12. Leave `Audio Sending` as `512 samples / 64 ms` unless a camera sounds better at `1024 samples / 128 ms`.

Blank settings are intentional. The mixin tries to read the IP address, username, and password from the ONVIF or RTSP camera that it is attached to. If the camera was added with the VIGI `admin` credentials, you usually do not need to enter anything again.

Auto-detection looks for common camera settings such as `ip`, `host`, `address`, `url`, `rtspUrl`, `username`, and `password`. It tries every URL candidate and extracts `user:password@` credentials only from a URL whose host matches the selected camera. A snapshot or proxy URL cannot supply another camera's password. Different Scrypted camera plugins expose different setting names, so manual overrides are available when detection cannot find everything.

## Manual Settings

Fill in the mixin settings only when auto-detection is missing something or the existing camera uses a different account.

| Setting | When to use it |
| --- | --- |
| `Host` | The camera IP was not detected, or the detected host is wrong. |
| `Username` | The existing ONVIF/RTSP camera was added with a non-admin user. Set this to `admin`. |
| `Admin Password` | The existing ONVIF/RTSP camera password is missing, wrong, or belongs to a non-admin user. |
| `Port` | The VIGI stream service is not reachable on `8800`. |
| `Talk Mode` | Choose `aec` for echo cancellation or `half_duplex` for one-way-at-a-time talkback. Default: `aec`. Changing this stops an active talk session. |
| `Audio Sending` | Choose `512 samples / 64 ms` (default) or `1024 samples / 128 ms`. Independent of Talk Mode. Changing this stops an active talk session. |
| `Channel` | Multi-channel devices only. Most standalone cameras should stay on `0`; channel 0 is omitted from the talk request, and non-zero values are sent. |

## Camera Controls

Enable OpenAPI on the camera web page under `Settings` > `Network Settings` > `OpenAPI`. Then enable the `VIGI Camera Controls` mixin on the Scrypted camera.

The controls mixin uses the official VIGI OpenAPI control interface:

1. Authenticate with `doAuth` on port `20443`.
2. Read and write speaker and microphone volume.
3. Read and write detection switches for motion, people, vehicle, tamper, line crossing, intrusion, area entry, area leave, drop and take, loitering, scene change, audio anomaly, and queue detection when the camera supports them.
4. For each supported detection, expose the camera `sound_alarm_enabled` and `light_alarm_enabled` switches, plus sensitivity or message push when the camera reports those fields.
5. Subscribe to `subscribeMsg` and turn camera events into Scrypted `MotionSensor`, `TamperSensor`, and `ObjectDetector` events.

Leave `Host`, `Username`, and `Admin Password` blank if the mixed camera already has the correct admin account. Leave `OpenAPI Port` as `20443` unless the camera uses a mapped port. Leave `Allow Self-Signed Certificate` on unless Scrypted already trusts the camera HTTPS certificate.

`Event Push` is on by default. When a detection is already enabled, the mixin turns that detection's message push on so Scrypted can receive events. HomeKit uses the motion sensor for activity and HomeKit Secure Video. Speaker volume is a Scrypted setting and `AudioVolumeControl` value.

## HomeKit

This plugin adds talkback and motion events to the Scrypted camera. HomeKit still needs to expose that camera through the Scrypted HomeKit plugin.

If the camera is already in Apple Home before you enable this mixin:

1. Enable `VIGI Two Way Audio` and `VIGI Camera Controls` on the Scrypted camera.
2. Restart or reload the camera in Scrypted.
3. Restart or reload the Scrypted HomeKit plugin.
4. Check the camera tile in the Home app for the talk button and motion sensor.

If the Home app still does not show talkback, remove and re-add the HomeKit accessory or bridge that contains the camera. Apple Home can cache accessory capabilities, so newly added Scrypted interfaces are not always picked up on an existing pairing.

## Troubleshooting

### `VIGI Two Way Audio` is not listed under Extensions

The target device must be a Scrypted `Camera` or `Doorbell` and must provide both `VideoCamera` and `Settings`. Add the camera through ONVIF or RTSP first, then reload the VIGI plugin.

### Talkback fails with an admin error

Use the camera's local `admin` account. VIGI talkback is currently expected to fail with non-admin users.

### Talkback fails with a host or password error

Open the mixin settings and manually set `Host`, `Username`, and `Admin Password`. Auto-detection depends on what the ONVIF or RTSP plugin exposes in its settings.

### Video works but talkback does not

Video and talkback use different camera endpoints. Confirm that Scrypted can reach the camera on port `8800` and check the Scrypted plugin logs for the exact VIGI error.

### Inspect actual RTP audio sizes and timing

Open the camera's **Console**. A successful talk session logs one start line and one compact summary after talkback stops, for example:

```text
VIGI Two Way Audio started: aec, 512 samples / 64 ms.
VIGI Two Way Audio ended: RTP [160B/20ms x250]; sent [512B/64ms x78]; mean write interval 64ms; overload drops 0 samples.
```

The RTP section reports incoming audio payload sizes, audio durations and counts. The sent section reports the reassembled PES audio sizes and counts, plus their average write interval. For 8 kHz mono PCMA, 160 bytes = 20 ms, 512 bytes = 64 ms, 1024 bytes = 128 ms. Overload drops count samples discarded from the bounded queue while the connection was blocked.

These are local receive/write measurements, not measurements of when the speaker played sound. FFmpeg banners, command lines and progress output are suppressed; warnings and errors remain visible. No audio contents are logged, and complete stderr lines are assembled before redacting `user:password@` or token-like values. Lines exceeding 8 KiB are omitted rather than logging potentially sensitive fragments.

### Camera returns `-52411`

The camera reports that its talk channel is already in use. End other talk sessions in Apple Home, the TP-Link app, or another Scrypted mixin, then try again.

### Camera controls fail with an OpenAPI error

Enable OpenAPI on the camera, confirm Scrypted can reach port `20443`, and use the local `admin` account. If the mixin settings show a camera controls error, the talkback mixin can still work on port `8800`.

### Motion events do not appear

Confirm `VIGI Camera Controls` is enabled, OpenAPI is on, motion or smart detection is enabled on the camera, and `Event Push` plus the detection `Message Push` switch are on.

### HomeKit pairing fails

HomeKit pairing, mDNS, and bridge issues are handled by Scrypted's HomeKit plugin. First confirm the VIGI mixin is enabled on the camera and its settings are correct, then troubleshoot HomeKit separately.
