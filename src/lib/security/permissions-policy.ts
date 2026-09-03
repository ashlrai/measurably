export function permissionsPolicyForPath(pathname: string): string {
  // The public scorer can request microphone access only after a direct user
  // action. Recognition still fails closed unless on-device processing is
  // available; every other route keeps both capabilities disabled.
  return pathname === "/"
    ? "camera=(), microphone=(self), on-device-speech-recognition=(self), geolocation=()"
    : "camera=(), microphone=(), on-device-speech-recognition=(), geolocation=()";
}
