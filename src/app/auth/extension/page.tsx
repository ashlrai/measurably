export default function ExtensionAuthPage() {
  return (
    <div className="min-h-screen flex items-center justify-center px-6">
      <div className="max-w-lg text-center">
        <h1 className="text-xl font-semibold">Secure extension pairing is required</h1>
        <p className="mt-3 text-foreground/70">
          The legacy browser-token bridge has been retired. Extension sign-in
          will return after the origin-bound native pairing flow is available.
        </p>
      </div>
    </div>
  );
}
