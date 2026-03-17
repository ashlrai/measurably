export default async function ExtensionSuccessPage({
  searchParams,
}: {
  searchParams: Promise<{ email?: string; status?: string }>;
}) {
  const params = await searchParams;
  const isError = params.status === "error";

  return (
    <div className="min-h-screen flex items-center justify-center">
      <div className="glass-card rounded-xl p-8 max-w-sm text-center">
        {isError ? (
          <>
            <h1 className="text-xl font-semibold mb-2">Sign-in failed</h1>
            <p className="text-foreground/70">Please close this tab and try again from the extension.</p>
          </>
        ) : (
          <>
            <h1 className="text-xl font-semibold mb-2">You&rsquo;re signed in!</h1>
            {params.email && (
              <p className="text-foreground/70 mb-2 text-sm">Signed in as {params.email}.</p>
            )}
            <p className="text-foreground/70 text-sm">You can close this tab — the extension will update automatically.</p>
          </>
        )}
      </div>
    </div>
  );
}
