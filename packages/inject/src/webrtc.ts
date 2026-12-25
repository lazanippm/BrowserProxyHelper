/**
 * Optionally hide WebRTC APIs (ARCHITECTURE §10.6, based on WebRTC Control). Disabled by default.
 * Remove global constructors for peer connections. This breaks video conferencing and sites can detect missing APIs.
 * The background webRTCIPHandlingPolicy setting provides the main protection against leaks. This option goes further.
 */
import { deleteProperty } from './natives.ts';

const WEBRTC_GLOBALS = [
  'RTCPeerConnection',
  'webkitRTCPeerConnection',
  'RTCDataChannel',
  'RTCDataChannelEvent',
  'RTCIceCandidate',
  'RTCIceTransport',
  'RTCDtlsTransport',
  'RTCSctpTransport',
  'RTCSessionDescription',
  'RTCPeerConnectionIceEvent',
  'RTCPeerConnectionIceErrorEvent',
  'RTCRtpSender',
  'RTCRtpReceiver',
  'RTCRtpTransceiver',
  'RTCTrackEvent',
  'RTCCertificate',
  'RTCStatsReport',
  'RTCDTMFSender',
  'RTCDTMFToneChangeEvent',
  'RTCError',
  'RTCErrorEvent',
  'RTCEncodedAudioFrame',
  'RTCEncodedVideoFrame',
  'RTCRtpScriptTransform',
];

export function hideWebRtc(): void {
  for (const name of WEBRTC_GLOBALS) deleteProperty(globalThis, name);
}
