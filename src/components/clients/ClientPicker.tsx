import { useQueryClient } from '@tanstack/react-query';
import { Building2, Check, Plus, Search, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/shared/Button';
import { Money } from '@/components/shared/DataDisplay';
import { Notice, Spinner } from '@/components/shared/Feedback';
import { useClientNames, useClientSearch, useClientSummary } from '@/hooks/useClients';
import { useDebounce } from '@/hooks/useDebounce';
import { formatDate } from '@/lib/date';
import { cn, errorMessage } from '@/lib/utils';
import { searchSimilarClients } from '@/services/clientService';
import type { ClientMatch } from '@/types';
import { createNameIndex, decideMatch, localSuggestions, type MatchDecision } from '@/utils/matching';
import { normalizeClientName } from '@/utils/normalizeClientName';
import { ClientFormModal } from './ClientFormModal';

export interface PickedClient {
  id: string;
  business_name: string;
}

interface ClientPickerProps {
  value: PickedClient | null;
  onChange: (client: PickedClient | null) => void;
  /** Allow creating a new client from here (Add Transaction). Off for pickers that only choose. */
  allowCreate?: boolean;
  label?: string;
  error?: string;
  autoFocus?: boolean;
}

const TAGS: Record<string, { text: string; className: string } | undefined> = {
  exact: { text: 'Exact match', className: 'bg-success-soft text-success' },
  high: { text: 'Very similar', className: 'bg-warning-soft text-warning' },
};

function MatchRow({ match, onSelect, action }: { match: ClientMatch; onSelect: () => void; action?: string }) {
  const tag = TAGS[match.match_type];
  const meta = [match.contact_person, match.phone, match.city].filter(Boolean).join(', ');
  return (
    <button type="button" onClick={onSelect} className="flex w-full items-center justify-between gap-4 rounded-lg px-3 py-2.5 text-left hover:bg-accent-soft">
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-2">
          <span className="truncate text-[15px] font-semibold text-ink">{match.business_name}</span>
          {tag && <span className={cn('rounded-md px-1.5 py-0.5 text-xs font-medium', tag.className)}>{tag.text}</span>}
          {!match.is_active && <span className="rounded-md bg-canvas px-1.5 py-0.5 text-xs font-medium text-muted">Inactive</span>}
        </span>
        <span className="mt-0.5 block truncate text-sm text-muted">
          {meta || 'No contact details'}
          {match.last_transaction_date ? `, last transaction ${formatDate(match.last_transaction_date)}` : ''}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end">
        <span className="text-xs text-muted">Outstanding</span>
        <Money value={match.outstanding} muteZero className="text-[15px] font-semibold" />
        {action && <span className="mt-0.5 text-sm font-medium text-accent">{action}</span>}
      </span>
    </button>
  );
}

/**
 * Business-name input with duplicate protection.
 *
 * While typing, suggestions appear instantly from the loaded name list (Fuse.js)
 * and are then replaced by the database's fuzzy search. When the owner finishes
 * (Enter, or leaving the field) the name is checked once more on the server:
 *   exact match        -> the existing client is selected automatically
 *   very similar       -> the owner is asked to confirm before anything happens
 *   somewhat similar   -> the candidates are listed next to "create new"
 *   nothing similar    -> "create new client" is offered
 * A client is never merged or created without an explicit choice.
 */
export function ClientPicker({ value, onChange, allowCreate = false, label = 'Client business name', error, autoFocus }: ClientPickerProps) {
  const inputId = useId();
  const queryClient = useQueryClient();
  const containerRef = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [decision, setDecision] = useState<{ query: string; result: MatchDecision } | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [autoSelected, setAutoSelected] = useState(false);
  const [createModal, setCreateModal] = useState<{ name: string; confirmed: boolean } | null>(null);

  const debounced = useDebounce(text, 250);
  const names = useClientNames();
  const index = useMemo(() => createNameIndex(names.data ?? []), [names.data]);
  const search = useClientSearch(debounced);
  const summary = useClientSummary(value?.id);

  const typed = normalizeClientName(text);
  const serverIsCurrent = normalizeClientName(debounced) === typed && search.data !== undefined;
  const instant = useMemo(() => localSuggestions(index, text), [index, text]);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const select = (client: PickedClient, viaExactMatch = false) => {
    onChange(client);
    setAutoSelected(viaExactMatch);
    setText('');
    setOpen(false);
    setDecision(null);
    setCheckError(null);
  };

  const clear = () => {
    onChange(null);
    setAutoSelected(false);
    setDecision(null);
  };

  /** The owner has finished typing: ask the database what this name matches. */
  const commit = async () => {
    const query = text.trim();
    if (normalizeClientName(query).length < 2 || checking) return;
    setOpen(false);
    setChecking(true);
    setCheckError(null);
    try {
      const results = await queryClient.fetchQuery({
        queryKey: ['clients', 'search', normalizeClientName(query), 8],
        queryFn: () => searchSimilarClients(query, 8),
        staleTime: 5_000,
      });
      const result = decideMatch(results);
      if (result.kind === 'exact') select({ id: result.client.id, business_name: result.client.business_name }, true);
      else setDecision({ query, result });
    } catch (e) {
      setCheckError(errorMessage(e));
    } finally {
      setChecking(false);
    }
  };

  /** The database said this name belongs to an existing client: select that client. */
  const selectExistingById = async (clientId: string) => {
    const loaded = names.data ?? [];
    const list = loaded.some((n) => n.id === clientId) ? loaded : ((await names.refetch()).data ?? []);
    const found = list.find((n) => n.id === clientId);
    if (found) select({ id: found.id, business_name: found.business_name });
  };

  const confirm = decision?.result.kind === 'confirm' ? decision.result : null;

  // ------------------------------ selected state -----------------------------
  if (value) {
    return (
      <div>
        <p className="mb-1.5 text-sm font-medium text-ink">{label}</p>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent/40 bg-accent-soft px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-white">
              <Building2 className="size-5" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="truncate text-base font-semibold text-ink">{value.business_name}</p>
              <p className="text-sm text-muted">
                {autoSelected ? 'Existing client found and selected. ' : ''}
                {summary.data ? (
                  <>
                    Outstanding <Money value={summary.data.outstanding} className="font-medium text-ink" />
                    {summary.data.last_transaction_date ? `, last transaction ${formatDate(summary.data.last_transaction_date)}` : ''}
                  </>
                ) : (
                  'Existing client'
                )}
              </p>
            </div>
          </div>
          <Button size="sm" icon={X} onClick={clear}>
            Change client
          </Button>
        </div>
      </div>
    );
  }

  // ------------------------------- typing state ------------------------------
  const serverRows = serverIsCurrent ? (search.data ?? []) : [];
  const showDropdown = open && typed.length >= 2 && !decision;

  return (
    <div ref={containerRef}>
      <label htmlFor={inputId} className="mb-1.5 block text-sm font-medium text-ink">
        {label}
        <span className="ml-0.5 text-danger" aria-hidden> *</span>
      </label>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted" aria-hidden />
        <input
          id={inputId}
          type="text"
          role="combobox"
          aria-expanded={showDropdown}
          aria-controls={`${inputId}-list`}
          aria-invalid={Boolean(error)}
          autoComplete="off"
          autoFocus={autoFocus}
          value={text}
          placeholder={allowCreate ? 'Type the business name, e.g. Sharma Auto Parts' : 'Search for a client'}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
            setDecision(null);
            setCheckError(null);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void commit();
            } else if (e.key === 'Escape') setOpen(false);
          }}
          onBlur={(e) => {
            // Leaving the field (not into its own suggestions) counts as "finished typing".
            if (allowCreate && !containerRef.current?.contains(e.relatedTarget as Node) && !decision) void commit();
          }}
          className={cn(
            'h-12 w-full rounded-lg border border-line-strong bg-surface pr-11 pl-11 text-base text-ink placeholder:text-muted/70 focus:border-accent focus:ring-2 focus:ring-accent/20 focus:outline-none',
            error && 'border-danger',
          )}
        />
        {(checking || (search.isFetching && typed.length >= 2)) && <Spinner className="absolute top-1/2 right-3.5 -translate-y-1/2" />}

        {showDropdown && (
          <div id={`${inputId}-list`} className="absolute top-full right-0 left-0 z-30 mt-2 max-h-96 overflow-y-auto rounded-xl border border-line bg-surface p-2 shadow-pop">
            {serverIsCurrent
              ? serverRows.map((match) => <MatchRow key={match.id} match={match} onSelect={() => select({ id: match.id, business_name: match.business_name })} />)
              : instant.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => select({ id: entry.id, business_name: entry.business_name })}
                    className="flex w-full items-center rounded-lg px-3 py-2.5 text-left text-[15px] font-semibold text-ink hover:bg-accent-soft"
                  >
                    {entry.business_name}
                  </button>
                ))}

            {serverIsCurrent && serverRows.length === 0 && <p className="px-3 py-3 text-[15px] text-muted">No existing client matches “{text.trim()}”.</p>}
            {!serverIsCurrent && instant.length === 0 && <p className="px-3 py-3 text-[15px] text-muted">Searching…</p>}

            {allowCreate && (
              <button
                type="button"
                onClick={() => void commit()}
                className="mt-1 flex w-full items-center gap-2.5 rounded-lg border-t border-line px-3 py-3 text-left text-[15px] font-medium text-accent hover:bg-accent-soft"
              >
                <Plus className="size-5" aria-hidden /> Add “{text.trim()}” as a new client
              </button>
            )}
          </div>
        )}
      </div>

      {error && !decision && (
        <p role="alert" className="mt-1.5 text-sm text-danger">
          {error}
        </p>
      )}
      {checkError && (
        <div className="mt-3">
          <Notice>{checkError}</Notice>
        </div>
      )}

      {/* ------------------------- decision after commit ----------------------- */}
      {decision && confirm && (
        <div className="mt-3 rounded-xl border border-warning/40 bg-warning-soft p-4">
          <p className="text-[15px] font-semibold text-ink">Is “{decision.query}” the same business as this existing client?</p>
          <div className="mt-3 rounded-lg border border-line bg-surface p-1">
            <MatchRow match={confirm.client} onSelect={() => select({ id: confirm.client.id, business_name: confirm.client.business_name })} />
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              variant="primary"
              icon={Check}
              onClick={() => select({ id: confirm.client.id, business_name: confirm.client.business_name })}
            >
              Yes, use {confirm.client.business_name}
            </Button>
            {allowCreate && (
              <Button icon={Plus} onClick={() => setCreateModal({ name: decision.query, confirmed: true })}>
                No, it is a different business
              </Button>
            )}
          </div>
          {confirm.others.length > 0 && (
            <div className="mt-4">
              <p className="mb-1 text-sm font-medium text-muted">Other similar clients</p>
              <div className="rounded-lg border border-line bg-surface p-1">
                {confirm.others.map((m) => (
                  <MatchRow key={m.id} match={m} action="Select" onSelect={() => select({ id: m.id, business_name: m.business_name })} />
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {decision?.result.kind === 'possible' && (
        <div className="mt-3 rounded-xl border border-line bg-surface p-4">
          <p className="text-[15px] font-semibold text-ink">Similar clients already exist. Pick one, or add “{decision.query}” as a new client.</p>
          <div className="mt-3 rounded-lg border border-line p-1">
            {decision.result.matches.map((m) => (
              <MatchRow key={m.id} match={m} action="Select" onSelect={() => select({ id: m.id, business_name: m.business_name })} />
            ))}
          </div>
          {allowCreate && (
            <Button className="mt-3" icon={Plus} onClick={() => setCreateModal({ name: decision.query, confirmed: true })}>
              None of these, add a new client
            </Button>
          )}
        </div>
      )}

      {decision?.result.kind === 'none' && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4">
          <p className="text-[15px] text-ink">
            No client named <span className="font-semibold">“{decision.query}”</span> exists yet.
          </p>
          {allowCreate && (
            <Button variant="primary" icon={Plus} onClick={() => setCreateModal({ name: decision.query, confirmed: false })}>
              Add as a new client
            </Button>
          )}
        </div>
      )}

      {allowCreate && (
        <ClientFormModal
          open={createModal !== null}
          onClose={() => setCreateModal(null)}
          initialName={createModal?.name}
          confirmedDistinct={createModal?.confirmed}
          onSaved={(client) => select(client)}
          onUseExisting={(id) => void selectExistingById(id)}
        />
      )}
    </div>
  );
}
