import React from "react";

import {
  deletePromptVaultLibrary,
  deletePromptVaultItem,
  getPromptVaultItem,
  getPromptVaultStatus,
  listPromptVaultItems,
  savePromptVaultItem,
  searchPromptVault,
  type PromptVaultItem,
  type PromptVaultItemSummary,
  type PromptVaultSearchResult,
  type PromptVaultStatus,
} from "./desktop-api";

type EmbeddingConfig = {
  enabled: boolean;
  runtime: "ollama" | "openai_compatible";
  endpoint: string;
  model: string;
};

export type PromptLibraryProps = {
  prompt: string;
  sourceSurface?: "owned_editor" | "composer_overlay" | "manual_note";
  onUsePrompt: (prompt: string) => void;
  onAddContext: (context: string) => { omitted: boolean };
  embeddingConfig?: EmbeddingConfig;
  embedText?: (text: string) => Promise<number[]>;
};

function formatSavedAt(value: number): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Saved locally";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  }).format(date);
}

export function PromptLibrary({
  prompt,
  sourceSurface = "owned_editor",
  onUsePrompt,
  onAddContext,
  embeddingConfig,
  embedText,
}: PromptLibraryProps) {
  const titleRef = React.useRef<HTMLInputElement>(null);
  const deleteCancelRef = React.useRef<HTMLButtonElement>(null);
  const deleteReturnFocusRef = React.useRef<HTMLButtonElement | null>(null);
  const searchSequence = React.useRef(0);
  const [status, setStatus] = React.useState<PromptVaultStatus | null>(null);
  const [items, setItems] = React.useState<PromptVaultItemSummary[]>([]);
  const [results, setResults] = React.useState<PromptVaultSearchResult[] | null>(null);
  const [selected, setSelected] = React.useState<PromptVaultItem | null>(null);
  const [saveOpen, setSaveOpen] = React.useState(false);
  const [title, setTitle] = React.useState("");
  const [saveConsent, setSaveConsent] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [busy, setBusy] = React.useState<"loading" | "saving" | "searching" | "opening" | "deleting" | null>("loading");
  const [deleteCandidate, setDeleteCandidate] = React.useState<PromptVaultItemSummary | null>(null);
  const [eraseOpen, setEraseOpen] = React.useState(false);
  const [eraseConfirmation, setEraseConfirmation] = React.useState("");
  const [notice, setNotice] = React.useState("Nothing is saved or searched until you choose an action.");

  const semanticAvailable = Boolean(embeddingConfig?.enabled && embedText);
  const hasCurrentPrompt = prompt.trim().length > 0;

  const refresh = React.useCallback(async () => {
    setBusy("loading");
    try {
      const nextStatus = await getPromptVaultStatus();
      setStatus(nextStatus);
      setItems(nextStatus.state === "ready" ? await listPromptVaultItems() : []);
    } catch {
      setStatus(null);
      setItems([]);
    } finally {
      setBusy(null);
    }
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  React.useEffect(() => {
    if (saveOpen) titleRef.current?.focus();
  }, [saveOpen]);

  React.useEffect(() => {
    if (deleteCandidate) deleteCancelRef.current?.focus();
  }, [deleteCandidate]);

  const openSave = () => {
    setTitle("");
    setSaveConsent(false);
    setSaveOpen(true);
    setNotice("Review the local-storage disclosure, name this prompt, then choose Save locally.");
  };

  const cancelSave = () => {
    setSaveOpen(false);
    setTitle("");
    setSaveConsent(false);
    setNotice("Save canceled. The current draft was not persisted.");
  };

  const save = async () => {
    const normalizedTitle = title.trim();
    if (!hasCurrentPrompt || !normalizedTitle || !saveConsent || status?.state !== "ready") return;
    setBusy("saving");
    let embeddingVector: number[] | undefined;
    let embeddingFailed = false;

    if (semanticAvailable && embedText) {
      try {
        embeddingVector = await embedText(prompt);
      } catch {
        embeddingFailed = true;
      }
    }

    try {
      const saved = await savePromptVaultItem({
        title: normalizedTitle,
        prompt,
        sourceSurface,
        embedding: embeddingVector && embeddingConfig ? {
          runtime: embeddingConfig.runtime,
          model: embeddingConfig.model,
          vector: embeddingVector,
        } : undefined,
      });
      setSaveOpen(false);
      setTitle("");
      setSaveConsent(false);
      setNotice(embeddingFailed
        ? "Saved locally without a semantic index. Keyword recall still works."
        : saved.indexed
          ? "Saved and indexed locally. Nothing was sent to a remote service."
          : embeddingVector
            ? "Saved locally, but the embedding was rejected. Keyword recall remains available."
            : "Saved locally without an embedding. Keyword recall remains available.");
      const [nextStatus, nextItems] = await Promise.all([
        getPromptVaultStatus(),
        listPromptVaultItems(),
      ]);
      setStatus(nextStatus);
      setItems(nextItems);
    } catch {
      setNotice("Save failed. The prompt was not added to the local library.");
    } finally {
      setBusy(null);
    }
  };

  const recall = async () => {
    const recallQuery = query.trim() || (hasCurrentPrompt ? prompt : "");
    if (!recallQuery || status?.state !== "ready") {
      setNotice("Enter a recall query or add a current draft first.");
      return;
    }

    const sequence = searchSequence.current + 1;
    searchSequence.current = sequence;
    setBusy("searching");
    setSelected(null);
    let embedding: number[] | undefined;
    let semanticFailed = false;

    if (semanticAvailable && embedText) {
      try {
        embedding = await embedText(recallQuery);
      } catch {
        semanticFailed = true;
      }
    }

    try {
      const found = await searchPromptVault({
        query: recallQuery,
        embedding,
        runtime: embedding ? embeddingConfig?.runtime : undefined,
        model: embedding ? embeddingConfig?.model : undefined,
      });
      if (searchSequence.current !== sequence) return;
      setResults(found);
      const usedSemanticMatch = found.some((result) => result.matchKind === "semantic");
      setNotice(semanticFailed
        ? "Semantic recall was unavailable, so this search used local keywords."
        : usedSemanticMatch
          ? `Found ${found.length} local ${found.length === 1 ? "match" : "matches"} with semantic recall.`
          : embedding
            ? `Found ${found.length} keyword ${found.length === 1 ? "match" : "matches"}; no same-model semantic match ranked in this result set.`
            : `Found ${found.length} local ${found.length === 1 ? "match" : "matches"} with keyword recall.`);
    } catch {
      if (searchSequence.current !== sequence) return;
      setResults(null);
      setNotice("Recall failed. No library content was added to the editor.");
    } finally {
      if (searchSequence.current === sequence) setBusy(null);
    }
  };

  const remove = async () => {
    if (!deleteCandidate) return;
    setBusy("deleting");
    try {
      const deleted = await deletePromptVaultItem(deleteCandidate.id);
      if (!deleted) {
        setNotice(`“${deleteCandidate.title}” was already absent. Refreshing the local index may help.`);
        setDeleteCandidate(null);
        window.requestAnimationFrame(() => {
          const fallback = document.querySelector<HTMLButtonElement>("#library .prompt-library-heading-actions button");
          (deleteReturnFocusRef.current?.isConnected ? deleteReturnFocusRef.current : fallback)?.focus();
        });
        return;
      }
      const remainingItems = items.filter((item) => item.id !== deleteCandidate.id);
      setItems(remainingItems);
      setResults((current) => current?.filter((result) => result.item.id !== deleteCandidate.id) ?? null);
      setSelected((current) => current?.id === deleteCandidate.id ? null : current);
      setNotice(`Removed “${deleteCandidate.title}” from the active library. Physical erasure remains device- and backup-dependent.`);
      setStatus((current) => current ? {
        ...current,
        itemCount: remainingItems.length,
        contentStored: remainingItems.length > 0,
        embeddingsStored: remainingItems.some((item) => item.indexed),
      } : current);
      setDeleteCandidate(null);
      window.requestAnimationFrame(() => {
        const fallback = document.querySelector<HTMLButtonElement>("#library .prompt-library-heading-actions button");
        (deleteReturnFocusRef.current?.isConnected ? deleteReturnFocusRef.current : fallback)?.focus();
      });
    } catch {
      setNotice(`Could not delete “${deleteCandidate.title}”. Nothing was removed.`);
    } finally {
      setBusy(null);
    }
  };

  const openItem = async (item: PromptVaultItemSummary) => {
    const fromSearch = results?.find((result) => result.item.id === item.id)?.item;
    if (fromSearch) {
      setSelected(fromSearch);
      return;
    }
    setBusy("opening");
    try {
      const opened = await getPromptVaultItem(item.id);
      if (!opened) {
        setNotice("That saved prompt is no longer available. Refreshing the local index may help.");
        setSelected(null);
        return;
      }
      setSelected(opened);
      setNotice(`Opened “${opened.title}” locally. It has not changed the editor.`);
    } catch {
      setSelected(null);
      setNotice("The selected prompt could not be opened. Nothing was added to the editor.");
    } finally {
      setBusy(null);
    }
  };

  const cancelDelete = () => {
    setDeleteCandidate(null);
    window.requestAnimationFrame(() => deleteReturnFocusRef.current?.focus());
  };

  const eraseLibrary = async () => {
    if (eraseConfirmation !== "DELETE LOCAL LIBRARY") return;
    setBusy("deleting");
    try {
      const result = await deletePromptVaultLibrary(eraseConfirmation);
      setItems([]);
      setResults(null);
      setSelected(null);
      setStatus(current => current ? {
        ...current,
        state: result.encryptedFilesRemoved ? "ready" : "locked",
        code: result.encryptedFilesRemoved ? "vault_available_not_created" : "vault_credential_missing",
        itemCount: 0,
        contentStored: false,
        embeddingsStored: false,
      } : current);
      setNotice(result.encryptedFilesRemoved
        ? "The local library key was revoked and its active encrypted files were removed. Backups and physical blocks remain OS-dependent."
        : "The library key was revoked, but unreadable encrypted files remain. Retry Remove unreadable files after closing other Measurably windows.");
      setEraseOpen(!result.encryptedFilesRemoved);
      setEraseConfirmation("");
    } catch {
      setNotice("The local library could not be erased. No success was assumed.");
    } finally {
      setBusy(null);
    }
  };

  const orphanedVault = status?.state === "locked" && status.code === "vault_credential_missing";
  const unavailableCopy = orphanedVault
    ? "The credential is already absent, but unreadable encrypted files remain. Close other Measurably windows, then use Remove unreadable files."
    : status?.state === "locked"
    ? "Your private library is locked. Unlock the device credential store, then refresh."
    : status?.state === "disabled"
      ? "Private prompt storage is disabled in this build. No prompt can be saved or recalled."
      : "The encrypted local prompt library did not answer. No prompt was saved or searched.";
  const libraryReady = status?.state === "ready";
  const displayItems = results?.map((result) => result.item) ?? items;
  const resultByItemId = new Map(results?.map((result) => [result.item.id, result]) ?? []);

  return (
    <section className="prompt-library" id="library" aria-labelledby="prompt-library-title">
      <header className="prompt-library-heading">
        <div>
          <h2 id="prompt-library-title">Private prompt library</h2>
          <p>Save only what you choose. Recall runs only when you ask.</p>
        </div>
        <div className="prompt-library-heading-actions">
          <span className={`vault-state ${libraryReady ? "is-ready" : "is-unavailable"}`}>
            {libraryReady ? `${status.itemCount} saved locally` : status?.state === "locked" ? "Library locked" : "Library unavailable"}
          </span>
          <button type="button" disabled={busy !== null} onClick={() => void refresh()}>
            {busy === "loading" ? "Checking…" : "Refresh"}
          </button>
          {(libraryReady && status.itemCount > 0) || orphanedVault ? (
            <button className="vault-delete-library" type="button" disabled={busy !== null} onClick={() => {
              setDeleteCandidate(null);
              setEraseConfirmation("");
              setEraseOpen(true);
            }}>{orphanedVault ? "Remove unreadable files…" : "Erase library…"}</button>
          ) : null}
        </div>
      </header>

      {!libraryReady ? (
        <div className="vault-unavailable" role="status">
          <strong>{orphanedVault ? "Vault cleanup required" : status?.state === "locked" ? "Unlock your library" : "Local library unavailable"}</strong>
          <p>{unavailableCopy}</p>
        </div>
      ) : (
        <div className="prompt-library-workspace">
          <div className="vault-actions-pane">
            <div className="vault-action-heading">
              <div>
                <h3>Save this draft</h3>
                <p>The prompt is not stored until you confirm below.</p>
              </div>
              {!saveOpen ? (
                <button type="button" disabled={!hasCurrentPrompt || busy !== null} onClick={openSave}>Save…</button>
              ) : null}
            </div>

            {saveOpen ? (
              <form className="vault-save-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
                <label htmlFor="vault-title">Prompt title</label>
                <input
                  ref={titleRef}
                  id="vault-title"
                  type="text"
                  value={title}
                  maxLength={120}
                  autoComplete="off"
                  placeholder="Name this prompt"
                  onChange={(event) => setTitle(event.target.value)}
                />
                <label className="vault-consent">
                  <input
                    type="checkbox"
                    checked={saveConsent}
                    onChange={(event) => setSaveConsent(event.target.checked)}
                  />
                  <span>Save this draft in Measurably’s encrypted library on this device. It can be recalled until I delete it.</span>
                </label>
                <p>{semanticAvailable
                  ? "Your configured local runtime may receive this text to create an embedding. No remote provider is used by Measurably."
                  : "This item will be saved without an embedding. Keyword recall will still work."}</p>
                <div className="vault-form-actions">
                  <button type="button" disabled={busy === "saving"} onClick={cancelSave}>Cancel</button>
                  <button className="vault-primary" type="submit" disabled={!title.trim() || !saveConsent || busy !== null}>
                    {busy === "saving" ? "Saving…" : "Save locally"}
                  </button>
                </div>
              </form>
            ) : null}

            <div className="vault-recall">
              <div className="vault-action-heading">
                <div>
                  <h3>Recall something useful</h3>
                  <p>Leave the query empty to use the current draft when you click Recall.</p>
                </div>
              </div>
              <label htmlFor="vault-query">Recall query</label>
              <form className="vault-search-row" onSubmit={(event) => { event.preventDefault(); void recall(); }}>
                <input
                  id="vault-query"
                  type="search"
                  value={query}
                  autoComplete="off"
                  placeholder="Describe what you need"
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      setQuery("");
                      setResults(null);
                      setSelected(null);
                    }
                  }}
                />
                <button className="vault-primary" type="submit" disabled={(!query.trim() && !hasCurrentPrompt) || busy !== null}>
                  {busy === "searching" ? "Recalling…" : "Recall"}
                </button>
              </form>
              <p>{semanticAvailable
                ? "Semantic recall uses only your explicitly configured local runtime."
                : "Keyword recall is ready. Enable a local embedding runtime for meaning-based matches."}</p>
            </div>
          </div>

          <div className="vault-results-pane" aria-busy={busy === "searching"}>
            <div className="vault-results-heading">
              <h3>{results === null ? "Saved prompts" : "Recall results"}</h3>
              <span>{results === null ? items.length : results.length}</span>
            </div>

            {displayItems.length === 0 ? (
              <div className="vault-empty">
                <strong>{results === null ? "Nothing saved yet" : "No close local matches"}</strong>
                <p>{results === null
                  ? "Save a prompt you would want again. Nothing is indexed until you choose Save."
                  : "Try a broader query, browse saved prompts, or save the current draft."}</p>
                {results !== null ? <button type="button" onClick={() => { setResults(null); setSelected(null); }}>Browse all saved prompts</button> : null}
              </div>
            ) : (
              <ol className="vault-list" aria-label={results === null ? "Saved prompts" : "Recall results"}>
                {displayItems.map((item) => (
                  <li key={item.id}>
                    <button
                      className={`vault-item ${selected?.id === item.id ? "is-selected" : ""}`}
                      type="button"
                      aria-pressed={selected?.id === item.id}
                      disabled={busy !== null}
                      onClick={() => void openItem(item)}
                    >
                      <span><strong>{item.title}</strong><small>{formatSavedAt(item.createdAtMs)}</small></span>
                      <span className="vault-index-state">{resultByItemId.get(item.id)?.matchKind === "semantic"
                        ? "Semantic match"
                        : item.indexed
                          ? "Indexed locally"
                          : "Keyword only"}</span>
                    </button>
                    <button
                      className="vault-delete"
                      type="button"
                      aria-label={`Delete ${item.title}`}
                      onClick={(event) => {
                        deleteReturnFocusRef.current = event.currentTarget;
                        setDeleteCandidate(item);
                      }}
                    >Delete</button>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      )}

      {selected ? (
        <div className="vault-preview" aria-labelledby="vault-preview-title">
          <div>
            <span>Selected prompt</span>
            <h3 id="vault-preview-title">{selected.title}</h3>
          </div>
          <pre tabIndex={0}>{selected.prompt}</pre>
          <div className="vault-preview-actions">
            <button type="button" onClick={() => {
              const result = onAddContext(selected.prompt);
              setNotice(result.omitted
                ? `Added “${selected.title}” as context, truncated at the editor limit.`
                : `Added “${selected.title}” as editable context.`);
            }}>Add as context</button>
            <button className="vault-primary" type="button" onClick={() => { onUsePrompt(selected.prompt); setNotice(`Replaced the editor with “${selected.title}”. Review before use.`); }}>Replace draft</button>
          </div>
        </div>
      ) : null}

      {deleteCandidate ? (
        <div
          className="vault-confirm"
          role="alertdialog"
          aria-modal="false"
          aria-labelledby="vault-delete-title"
          onKeyDown={(event) => {
            if (event.key === "Escape" && busy !== "deleting") cancelDelete();
          }}
        >
          <div>
            <strong id="vault-delete-title">Delete “{deleteCandidate.title}”?</strong>
            <p>This removes the saved prompt and embedding from the active library. Device storage or backups may retain recoverable blocks.</p>
          </div>
          <div>
            <button ref={deleteCancelRef} type="button" disabled={busy === "deleting"} onClick={cancelDelete}>Keep it</button>
            <button className="vault-danger" type="button" disabled={busy !== null} onClick={() => void remove()}>{busy === "deleting" ? "Deleting…" : "Delete locally"}</button>
          </div>
        </div>
      ) : null}

      {eraseOpen ? (
        <form
          className="vault-confirm vault-erase-confirm"
          role="alertdialog"
          aria-modal="false"
          aria-labelledby="vault-erase-title"
          onSubmit={(event) => { event.preventDefault(); void eraseLibrary(); }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && busy !== "deleting") {
              setEraseOpen(false);
              setEraseConfirmation("");
            }
          }}
        >
          <div>
            <strong id="vault-erase-title">{orphanedVault ? "Remove unreadable vault files?" : "Erase the entire private library?"}</strong>
            <p>{orphanedVault ? "The credential is already absent. Retry removal after closing other Measurably windows." : "This revokes its device credential and removes active encrypted files."} Type <b>DELETE LOCAL LIBRARY</b> to confirm. Backups and physical blocks remain OS-dependent.</p>
            <label htmlFor="vault-erase-confirmation">Confirmation phrase</label>
            <input
              id="vault-erase-confirmation"
              autoFocus
              autoComplete="off"
              value={eraseConfirmation}
              onChange={(event) => setEraseConfirmation(event.target.value)}
            />
          </div>
          <div>
            <button type="button" disabled={busy === "deleting"} onClick={() => { setEraseOpen(false); setEraseConfirmation(""); }}>Cancel</button>
            <button className="vault-danger" type="submit" disabled={busy !== null || eraseConfirmation !== "DELETE LOCAL LIBRARY"}>{busy === "deleting" ? "Erasing…" : "Erase library"}</button>
          </div>
        </form>
      ) : null}

      <p
        className="vault-notice"
        role={/failed|could not|unavailable/i.test(notice) ? "alert" : "status"}
        aria-live={/failed|could not|unavailable/i.test(notice) ? "assertive" : "polite"}
      >{notice}</p>
    </section>
  );
}
