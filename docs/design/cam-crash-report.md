# C920 (046d:082d) USB dropouts — evidence-based diagnosis

Date: Tue 2026-12-22, investigation ~21:03–21:10 CET (SilverPC, kernel 7.0.0-30-generic)
Method: READ-ONLY only. `journalctl -b/-b -1/-b -2 (-k/--user)`, `lsusb`, `lsusb -t`, `/sys/bus/usb/devices/*`. No settings changed, no processes touched, no repo edits.

## Verdict (ranked)

1. **The camera unit itself (device firmware/hardware, incl. its captive cable) — most likely.** It fails at the USB control-transfer level (`-110` timeouts, `-71` EPROTO, "device not accepting address", "unable to read config") and *spontaneously dropped and re-enumerated on the same port with no human touch* (21:01:21 → 21:01:35). A kernel port power-cycle at 12:18 did not revive it; only physical replug / long unpowered rest (20:55) did. Device/cable travelled with it when moved to a different controller (3-1) and the post-connect reset pattern followed it there.
2. **Autosuspend wake failure as a contributing trigger — plausible, cheap to test, not sufficient alone.** Device is `power/control=auto`, `autosuspend_delay_ms=2000` (global `usbcore/autosuspend=2`). Every successful enumeration is followed 5–37 s later by a host `reset high-speed USB device`, including healthy boots — consistent with a suspend/resume or probe-open reset cycle. But suspend alone does not explain `USB disconnect` + descriptor `-71` errors, and the same setting was stable for the prior 6 days.
3. **Port 1-8 / AMD 400-series xHCI (03:00.0) port flakiness — possible but weakening.** All failures before 21:03 were on 1-8, but no other Bus 001 device failed today/this boot, the kernel's own port power-cycle didn't restore the camera at 12:18, and the reset pattern followed the camera to 3-1 (different controller). The move to 3-1 is a live discriminator: still present at 21:10:07.
4. **Contention / an app grabbing or resetting the device — unlikely as primary cause.** Resets follow enumerations and Crew scopes were launching around 21:01, but the first failure today (12:16:42) occurred with the screen locked and no PipeWire/camera activity in the user journal, and descriptor-read errors are below userspace.
5. **Hub power / over-current — ruled out as primary.** There is no external hub (direct root-hub ports). No `over-current`, `cannot enable port` lines on 2026-12-22. Camera is bus-powered, MaxPower 500mA.
6. **Whole Bus 001 / root hub flaky — ruled out.** `journalctl -b -k --since 2026-12-22 -g 'USB disconnect'` = only 4 lines: 3× camera 1-8 failures + 1× manual mouse move (3-1, 21:03:21). Up2Stream (1-2), Corsair bridge (1-6), BT500 (1-9) had zero drops/errors today. This boot's `-71` (6 lines) and `-110` (8 lines) errors are *all* Dec 22, *all* usb 1-8.

## Timeline — today (2026-12-22, CET, kernel journal)

| Time | Event |
|---|---|
| 01:36:08 | Only PipeWire C920 entry today: mic node xrun (device stayed up) |
| 12:16:08–09 | Screen-locker auth activity (kscreenlocker_greet) — no camera app activity |
| 12:16:42 | `usb 1-8: reset high-speed USB device number 4` — **first symptom** |
| 12:16:48–12:17:26 | 4× `device descriptor read/64, error -110` (ETIMEDOUT), 2 further resets |
| 12:17:31–12:17:46 | `Device not responding to setup address` ×3, `device not accepting address 4, error -71` ×2 |
| 12:17:46 | `usb 1-8: USB disconnect, device number 4` |
| 12:17:47–12:18:51 | Re-enumeration attempts dev 6,7,8,9 all fail `-110`/`-71`; 12:18:30 `usb usb1-port8: attempt power cycle`; 12:18:51 `usb1-port8: unable to enumerate USB device` — host gives up |
| 12:18:51–20:55:38 | Camera absent at OS level (no connect attempts logged) |
| 20:55:38–41 | Replug (owner): dev 10, `idVendor=046d idProduct=082d`, serial E480FD4F, `uvcvideo 1-8:1.0: Found UVC 1.00 device HD Pro Webcam C920` |
| 20:55:50 | `usb 1-8: reset … device number 10` (9 s after enum — same pattern as healthy boots) |
| 21:01:21 | `usb 1-8: USB disconnect, device number 10` (5m40s after enum) |
| 21:01:22–25 | dev 11 re-enumeration fails: `device descriptor read/64, error -71`, `unable to read config index 0 descriptor/start: -71`, `can't read configurations, error -71` |
| 21:01:32–35 | **Spontaneous** successful re-enumeration dev 13, same port 1-8, no replug — device recovered itself |
| 21:02:06 | `usb 1-8: reset … device number 13` |
| 21:03:17 | `usb 1-8: USB disconnect, device number 13` (102 s after enum) |
| 21:03:20 | Investigation `lsusb`: camera ABSENT |
| 21:03:21–26 | Owner moves mouse: `usb 3-1: USB disconnect` (mouse), then mouse appears on former camera port `usb 1-8` (1bcf:08a0, low-speed) |
| 21:03:34–37 | Owner moves camera to `usb 3-1` (Bus 003, different controller): dev 4, uvcvideo found |
| 21:04:14 | `usb 3-1: reset … device number 4` (37 s after enum — reset pattern followed device) |
| 21:10:07 | Camera still present on 3-1 (`lsusb -t`, runtime_status=active, /dev/video0-2) — >6 min, past the 20:55 episode's 5m40s lifespan, but far too short to clear it |

### Prior history (context: this is sudden onset today)

- Boot -1 (2026-12-15 10:36 → Dec 16 01:52): `uvcvideo 1-8:1.0: Found … C920` 10:36:38, reset 10:36:43, **zero USB disconnects**.
- Boot -2 (2026-12-14 → 15): zero USB disconnects.
- Boot 0 (2026-12-16 11:46 → now): camera on 1-8, reset 11:46:14 (5 s after enum), then **stable ~6 days**. Only precursor: 2026-12-21 18:02:36 `uvcvideo 1-8:1.1: Failed to resubmit video URB (-1)` (single) and a run of PipeWire mic xruns on the C920 mic node Dec 21 16:35–19:55. No disconnects until today 12:16:42.
- All `-71`/`-110` errors this boot: Dec 22 only, usb 1-8 only.

Note on resets: a host reset 5–37 s after every enumeration (healthy boots included, both controllers) appears systematic in this setup (probe/open-related; caller not logged). A reset alone is not the failure — failure is `-110`/`-71` cascade within seconds of a reset (12:16) or a bare `USB disconnect` minutes after one (21:01, 21:03).

## Topology

- Original: **1-8 = direct root-hub port, no external hub.** `/sys/devices/pci0000:00/0000:00:01.3/0000:03:00.0/usb1/1-8`; AMD 400 Series Chipset USB 3.1 xHCI (03:00.0); root hub usb1 `1d6b:0002`, 10 ports. `lsusb -t`: `Bus 001.Port 001: Dev 001, Class=root_hub, Driver=xhci_hcd/10p` → Port 008.
- Current (since 21:03:37): **3-1 = direct root-hub port on a different controller.** `…0000:28:00.3/usb3/3-1`; AMD Matisse USB 3.0 xHCI (28:00.3); root hub usb3, 4 ports. Camera is the only high-speed (480M) device on Bus 001 and on Bus 003; other Bus 001 devices are 12M (1-2 Up2Stream audio, 1-6 Corsair bridge, 1-9 ASUS BT500) — their silence today does not fully exonerate HS signalling on 1-8, but does exonerate the bus/root hub generally.
- Device: `046d:082d`, bcdDevice 0.11, serial E480FD4F, bMaxPacketSize0 64, Bus Powered, MaxPower 500mA; interfaces: UVC video (uvcvideo), UVC metadata, 2× snd-usb-audio (mic). Its cable is captive — a cable fault and a device fault travel together and cannot be separated from logs alone.

## Power / autosuspend

- Camera present on 3-1 during investigation: `power/control=auto`, `power/autosuspend_delay_ms=2000`, `power/runtime_status=active`, `power/persist` present, `authorized=1`, `speed=480`. Global default `/sys/module/usbcore/parameters/autosuspend=2` (s).
- For contrast, Bus 001 devices 1-2 (Up2Stream) and 1-6 (Corsair bridge) show `power/control=on`; BT500 (1-9) and the camera show `auto`. So per-device udev power rules demonstrably exist for some devices on this box, not for the camera.
- No system suspend/resume kernel lines on 2026-12-22 (`-g suspend` / `-g resume` on `-b -k`: no entries) — system-level suspend is not involved. Runtime (USB) autosuspend leaves no kernel log line, so it can neither be confirmed nor excluded retrospectively; see test 3 below.
- No `over-current` / `cannot enable port` / hub-power lines Dec 22. The only power-related line is the kernel's own recovery: 12:18:30 `usb usb1-port8: attempt power cycle`, after which enumeration still failed (12:18:51 unable to enumerate).

## PipeWire / WirePlumber side (beep correlation)

- At each successful enumeration the user journal shows the video node being (re)created: 20:55:41, 21:01:35–36 and 21:03:37 `wireplumber … WARN V4L2 … Unsupported V4L2 pixel format H264` + `pipewire … libcamera v0.2.0` — matching kernel `uvcvideo … Found UVC` timestamps exactly. Node teardown on disconnect is not logged at this verbosity, but creation-on-enumeration confirms downstream churn tracks the kernel events (the audible beeps).
- `journalctl --user -b --since 2026-12-22 -g C920`: only the 01:36:08 mic xrun. No PipeWire/v4l2 errors at 12:16, 21:01 or 21:03 drop times. Crew/VDO presence is downstream, consistent with "devices absent at OS level when down".

## Hypothesis evidence summary

| Hypothesis | For | Against |
|---|---|---|
| Dying C920 HW/FW (incl. captive cable) | Sudden onset after 6 stable days; spontaneous disconnect→re-enumerate 21:01:21–35 without touch; `-110`/`-71` control-transfer failures even after kernel port power-cycle (12:18); single `uvcvideo … Failed to resubmit video URB (-1)` precursor Dec 21 18:02; reset-then-die pattern followed it to 3-1 | No direct temperature/wear data; cable vs device internals indistinguishable from logs |
| Autosuspend wake failure (contributing) | `control=auto`, 2 s delay; a reset follows every enum 5–37 s (healthy boots too); devices that fail to wake typically get reset | Stable 6 days on same setting; does not by itself produce `USB disconnect` + descriptor `-71`; no PM log lines |
| Port 1-8 / 03:00.0 xHCI flaky | All pre-move failures on 1-8; `-71` is a classic signalling error | Other Bus 001 devices unaffected today/boot; kernel port power-cycle didn't revive it; pattern followed camera to 3-1; mouse (low-speed) now on 1-8 is a weak only test |
| App contention / reset storm (Crew, PipeWire, VDO) | Resets shortly after enums; Crew scopes launching 20:59–21:03 around evening drops | First drop 12:16 during screen lock with zero camera/PipeWire user activity; failures are at descriptor level, below userspace; stable for 6 days previously |
| Hub power / over-current | — | No external hub; no over-current lines; other bus devices fine |
| Whole Bus 001 flaky | — | Only camera disconnects/errors Dec 22 and this boot (`-71`/`-110` exclusively 1-8) |

Correlation checks: drops do **not** correlate with system suspend (none today), time-of-day, or a specific app start (12:16 drop had no camera activity). Evening drops happen to sit inside a period of frequent Crew scope launches, but the midday drop breaks that theory as a primary cause. Load at investigation was ~3.6 (uptime) — unremarkable, no kernel load-related USB errors.

## Concrete next-step tests for the owner (describe only — nothing applied)

1. **Leave the camera on 3-1 and observe for hours** (already done at 21:03:37; alive at 21:10:07). If it now survives many hours including overnight, port 1-8 / controller 03:00.0 moves up the ranking. If it drops on 3-1 with the same `-71`/`-110` signature, the camera/cable is condemned — port/controller exonerated. Watch command: `journalctl -b -k -f -g 082d` (or `-g 'usb 3-1'`).
2. **Other-host test (decisive for device vs this PC):** plug the C920 into a different computer (direct rear port, no hub), leave it enumerated/streaming for hours. Same dropouts there → camera/captive cable is dying; stable there → this PC's ports/host side. This is the single most informative test.
3. **Autosuspend elimination test (if test 1 shows drops on 3-1 too, before retiring the camera):** a udev rule setting `ATTR{power/control}="on"` (and optionally `ATTR{power/autosuspend_delay_ms}="-1"`) for `idVendor 046d / idProduct 082d` — same pattern this box already uses for devices 1-2 and 1-6. Describe-only here; apply via a new file in `/etc/udev/rules.d/` + `udevadm control --reload` + replug, verify with `cat /sys/bus/usb/devices/<port>/power/control`. If drops stop with autosuspend off, wake-failure was the trigger (even then, a healthy camera arguably shouldn't die at descriptor level).
4. **Port 1-8 HS test:** put any known-good *high-speed* (480M) device (not the low-speed mouse currently there) on 1-8 for hours. Errors there → port/controller; clean → port exonerated.
5. **Physical:** inspect/reseat the captive cable, avoid strain at the connector, keep the camera ventilated (these units run warm; heat worsens marginal contacts/firmware). Note the C920's cable cannot be swapped independently — a cable fault means replacing the unit.
6. **Replacement-camera control:** if a different webcam runs stably on 1-8, the C920 is confirmed faulty and can be retired/benched.

## Bottom line

Sudden-onset today (Dec 22) after 6 stable days: the C920 repeatedly stops responding at the USB descriptor level (`-110` then `-71`), kernel port power-cycle doesn't revive it, it once spontaneously re-enumerated on the same port, and the reset-then-die pattern followed it to a different controller. That points at the camera unit (firmware/hardware/captive cable) first, autosuspend-wake as a possible contributing trigger second, and the 1-8 port third. Hub power, whole-bus failure, system suspend, and Crew/VDO contention are not supported by the logs. Tests 1+2 above will settle device-vs-PC conclusively.

