import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, ChevronDown, CircleHelp } from "lucide-react";
import { cn } from "cn";
import { ApiError } from "../api/client";
import {
  programsApi,
  type ConfigParameter,
  type LanguageVersion,
  type ProgramCard,
} from "../api/strategyPrograms";
import { href, setLeaveGuard } from "../router";
import { programErrorText } from "../utils/pricing";
import {
  changesOf,
  consequenceOf,
  DEFAULT_PROGRAM,
  defaultOf,
  formatDuration,
  formatSetting,
  PAID_ENABLED,
  PAID_LIMIT,
  paidChangesState,
  PILOT_OFFERS,
  parseSetting,
  PROGRAMS_ENABLED,
  saveOrder,
  SEGMENT_RULES,
  SETTING_GROUPS,
  SETTINGS,
  toRaw,
  valueOf,
  type SettingDef,
  type SettingSection,
} from "../utils/pricingSettings";
import { ActionDialog } from "./pricingShared";
import { SearchableCombobox } from "./MarketplaceCombobox";
import { Button, ErrorBox, SegmentedControl, SelectField } from "./ui";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "./ui/collapsible";
import { Input } from "./ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

const SECTIONS: [SettingSection, string][] = [
  ["engine", "Engine"],
  ["paid", "Paid price changes"],
  ["assignment", "Segment assignment"],
];

const UNITS: Partial<Record<SettingDef["kind"], string>> = {
  count: "per day",
  hours: "h",
  seconds: "s",
};

const Warning: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
    <span>{children}</span>
  </p>
);

const LINK =
  "text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

/** The pilot offer list, read-only: segment mappings add and remove its offers. */
const PILOT_PREVIEW = 50;

const PilotOffers: React.FC<{ ids: number[] }> = ({ ids }) => {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const [query, setQuery] = useState("");
  const needle = query.trim();
  const matches = needle
    ? ids.filter((id) => String(id).includes(needle))
    : ids;
  const shown = needle || all ? matches : matches.slice(0, PILOT_PREVIEW);
  const [copy, setCopy] = useState<"Copy ids" | "Copied" | "Copy failed">(
    "Copy ids",
  );
  const copyIds = () =>
    navigator.clipboard
      .writeText(ids.join(", "))
      .then(
        () => setCopy("Copied"),
        () => setCopy("Copy failed"),
      )
      .finally(() => setTimeout(() => setCopy("Copy ids"), 2000));
  return (
    <div className="flex flex-col gap-3 py-4 pl-3 pr-1">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <div className="flex min-w-0 flex-col gap-1 sm:max-w-md">
          <span className="text-sm font-medium text-foreground">
            Offers the engine may price
          </span>
          <p className="text-xs text-muted-foreground">
            Kept by segment mappings: an enabled mapping adds its offers,
            deleting it removes them. Read-only.
          </p>
        </div>
        <div className="flex shrink-0 flex-col gap-1.5 sm:items-end">
          <span className="text-sm tabular-nums text-foreground">
            {ids.length} {ids.length === 1 ? "offer" : "offers"}
          </span>
          {ids.length > 0 && (
            <span className="flex gap-3">
              <button type="button" onClick={copyIds} className={LINK}>
                {copy}
              </button>
              <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
                className={cn(LINK, "inline-flex items-center gap-1")}
              >
                {open ? "Hide ids" : "Show ids"}
                <ChevronDown
                  className={cn(
                    "size-3.5 transition-transform",
                    open && "rotate-180",
                  )}
                />
              </button>
            </span>
          )}
        </div>
      </div>
      {open && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Find an offer id"
              inputMode="numeric"
              aria-label="Find an offer id"
              className="h-8 w-full font-mono text-xs sm:w-48"
            />
            {needle && (
              <span className="text-xs text-muted-foreground" role="status">
                {matches.length === 0
                  ? "Not on the list."
                  : `${matches.length} ${matches.length === 1 ? "match" : "matches"}`}
              </span>
            )}
          </div>
          {shown.length > 0 && (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-x-3 gap-y-1 font-mono text-xs tabular-nums text-muted-foreground">
              {shown.map((id) => (
                <li key={id}>{id}</li>
              ))}
            </ul>
          )}
          {!needle && ids.length > PILOT_PREVIEW && (
            <button
              type="button"
              onClick={() => setAll(!all)}
              className={cn(LINK, "self-start")}
            >
              {all ? "Show fewer" : `Show all ${ids.length}`}
            </button>
          )}
        </div>
      )}
    </div>
  );
};

const Note: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="flex items-start gap-2 rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground">
    <Check className="mt-0.5 size-3.5 shrink-0" />
    <span>{children}</span>
  </p>
);

/** Pricing → Settings: typed controls for the config parameters of strategy programs, saved together after a review. */
export const PricingSettings: React.FC = () => {
  const [params, setParams] = useState<Map<string, ConfigParameter> | null>(
    null,
  );
  const [versions, setVersions] = useState<LanguageVersion[]>([]);
  const [programs, setPrograms] = useState<ProgramCard[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [reviewOpen, setReviewOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  useEffect(() => {
    let stale = false;
    Promise.all(SETTING_GROUPS.map((group) => programsApi.configGroup(group)))
      .then(
        (groups) =>
          !stale &&
          setParams(new Map(groups.flat().map((param) => [param.slug, param]))),
      )
      .catch(
        (caught) =>
          !stale &&
          setLoadError(
            `Settings could not be loaded: ${programErrorText(caught)}`,
          ),
      );
    programsApi
      .versions()
      .then((all) => !stale && setVersions(all))
      .catch(console.error);
    programsApi
      .list()
      .then((all) => !stale && setPrograms(all))
      .catch(console.error);
    return () => {
      stale = true;
    };
  }, [reload]);

  const { changes, invalid } = useMemo(
    () => (params ? changesOf(params, draft) : { changes: [], invalid: [] }),
    [params, draft],
  );
  const dirty = changes.length > 0 || invalid.length > 0;

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirty) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    const release = setLeaveGuard(
      () => !dirty || window.confirm("Discard unsaved settings?"),
    );
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      release();
    };
  }, [dirty]);

  useEffect(() => {
    if (saved === null) return;
    const timer = window.setTimeout(() => setSaved(null), 4000);
    return () => window.clearTimeout(timer);
  }, [saved]);

  if (loadError) {
    return (
      <div className="flex flex-col items-start gap-3">
        <ErrorBox message={loadError} />
        <Button
          variant="outline"
          onClick={() => {
            setLoadError(null);
            setReload((n) => n + 1);
          }}
        >
          Retry
        </Button>
      </div>
    );
  }
  if (!params) {
    return (
      <div className="flex flex-col gap-3" aria-label="Loading settings">
        {[0, 1, 2].map((n) => (
          <div key={n} className="h-40 rounded-xl bg-muted/40 animate-pulse" />
        ))}
      </div>
    );
  }

  const programName = (id: number) => {
    const program = programs.find((candidate) => candidate.id === id);
    return program ? `${program.name} (${program.slug})` : `Program #${id}`;
  };
  const rawOf = (def: SettingDef) => {
    const param = params.get(def.slug);
    return draft[def.slug] ?? (param ? toRaw(valueOf(def, param)) : "");
  };
  /** The value that would be live after saving: the valid draft, else the stored value. */
  const effective = (slug: string) => {
    const def = SETTINGS.find((candidate) => candidate.slug === slug)!;
    const param = params.get(slug);
    if (!param) return def.fallbackDefault;
    const parsed = parseSetting(def, rawOf(def), param);
    return "value" in parsed ? parsed.value : valueOf(def, param);
  };
  const edit = (def: SettingDef, raw: string) => {
    const param = params.get(def.slug);
    setDraft((prev) => {
      const next = { ...prev };
      if (param && raw === toRaw(valueOf(def, param))) delete next[def.slug];
      else next[def.slug] = raw;
      return next;
    });
  };

  const save = async () => {
    setBusy(true);
    setSaveError(null);
    const failures: string[] = [];
    let done = 0;
    for (const change of saveOrder(changes)) {
      try {
        // blank note → null → left out of the PUT, so each row keeps its own team note
        const updated = await programsApi.setConfig(
          change.param.id,
          change.to,
          note.trim() || null,
        );
        setParams((prev) => new Map(prev).set(updated.slug, updated));
        setDraft((prev) => {
          const next = { ...prev };
          delete next[change.def.slug];
          return next;
        });
        done += 1;
      } catch (caught) {
        const reason =
          caught instanceof ApiError && caught.status === 403
            ? "you need the Config:manage permission."
            : programErrorText(caught);
        failures.push(`${change.def.label}: ${reason}`);
      }
    }
    setBusy(false);
    if (failures.length) {
      setSaveError(
        `${done ? `Saved ${done}; ` : ""}not saved: ${failures.join(" · ")}`,
      );
      return;
    }
    setReviewOpen(false);
    setNote("");
    setSaved(done);
  };

  const control = (
    def: SettingDef,
    param: ConfigParameter,
    error: string | null,
  ) => {
    const raw = rawOf(def);
    if (def.kind === "switch") {
      return (
        <SegmentedControl
          value={raw === "true" ? "true" : "false"}
          ariaLabel={def.label}
          onChange={(next) => edit(def, next)}
          options={[
            { value: "true", label: "On" },
            { value: "false", label: "Off" },
          ]}
        />
      );
    }
    if (def.kind === "version") {
      const numbers = [
        ...new Set([...versions.map((version) => version.number), Number(raw)]),
      ].sort((a, b) => a - b);
      return (
        <SelectField
          value={raw}
          ariaLabel={def.label}
          onChange={(next) => edit(def, next)}
          options={numbers.map((number) => ({
            value: String(number),
            label: `v${number}`,
          }))}
        />
      );
    }
    if (def.kind === "program") {
      return (
        <SearchableCombobox
          value={raw}
          ariaLabel={def.label}
          className="sm:w-80"
          placeholder={`Program #${raw}`}
          searchPlaceholder="Search programs…"
          emptyText="No program matches."
          onChange={(next) => edit(def, next || "0")}
          options={[
            { value: "0", label: "None: hold these offers" },
            ...programs
              .filter(
                (program) => !program.fixRequired || String(program.id) === raw,
              )
              .map((program) => ({
                value: String(program.id),
                label: `${program.name} · v${program.languageVersion}`,
                hint: program.slug,
              })),
          ]}
        />
      );
    }
    const [min, max] = [param.min ?? def.range[0], param.max ?? def.range[1]];
    return (
      <span className="flex items-center gap-2">
        <Input
          value={raw}
          inputMode="numeric"
          aria-label={def.label}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${def.slug}-error` : undefined}
          onChange={(event) => edit(def, event.target.value)}
          className="w-24 text-right font-mono tabular-nums"
          min={min}
          max={max}
        />
        <span className="w-12 text-xs text-muted-foreground">
          {UNITS[def.kind]}
        </span>
      </span>
    );
  };

  const programsOn = effective(PROGRAMS_ENABLED) === true;
  const pilotValue = params.get(PILOT_OFFERS)?.value;
  // shortcut: a stored value that is not a list reads as empty; the backend keeps it a JSON list
  const pilot = params.has(PILOT_OFFERS)
    ? Array.isArray(pilotValue)
      ? (pilotValue as number[])
      : []
    : null;
  // segment rules only steer pricing while programs are off
  const idle = (change: { def: SettingDef }) =>
    programsOn && change.def.slug === SEGMENT_RULES;
  const paid = paidChangesState(
    effective(PAID_ENABLED) === true,
    Number(effective(PAID_LIMIT)),
  );

  const row = (def: SettingDef) => {
    const param = params.get(def.slug);
    const raw = rawOf(def);
    const parsed = param ? parseSetting(def, raw, param) : null;
    const error = parsed && "error" in parsed ? parsed.error : null;
    const value = parsed && "value" in parsed ? Number(parsed.value) : null;
    const changed = def.slug in draft;
    const program =
      def.kind === "program" && value
        ? programs.find((candidate) => candidate.id === value)
        : undefined;
    const hint =
      value === null ||
      def.kind === "switch" ||
      def.kind === "version" ||
      def.kind === "program"
        ? null
        : value === 0 && def.zero
          ? def.zero
          : def.kind === "hours"
            ? `= ${formatDuration(value * 3600)}${def.zero ? ` · ${def.zero.split(":")[0]}` : ""}`
            : def.kind === "seconds"
              ? `= ${formatDuration(value)}`
              : def.zero;

    // a warning appears under its own row, after the control was used, so the control itself never moves
    const below =
      def.slug === PROGRAMS_ENABLED && !programsOn
        ? "Programs are off: offers use the old strategies and segment cut/hike rules. Program settings take effect once programs are on."
        : def.slug === DEFAULT_PROGRAM && programsOn && value === 0
          ? "No default program: offers without a pinned program are held at their price."
          : null;

    return (
      <div key={def.slug} className="flex flex-col gap-3 py-4">
        <div
          className={cn(
            "flex flex-col gap-3 border-l-2 pl-3 pr-1 sm:flex-row sm:items-start sm:justify-between sm:gap-6",
            changed ? "border-l-primary" : "border-l-transparent",
          )}
        >
          <div className="flex min-w-0 flex-col gap-1 sm:max-w-md">
            <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1">
              <span className="text-sm font-medium text-foreground">
                {def.label}
              </span>
              {changed && (
                <span className="text-[11px] font-medium text-primary">
                  Changed
                </span>
              )}
              {/* reference help (slug + catalog text): a click-open popover, so it works on touch and the slug can be copied */}
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="self-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    aria-label={`About ${def.label}`}
                  >
                    <CircleHelp className="size-3.5" />
                  </button>
                </PopoverTrigger>
                <PopoverContent side="top" align="start" className="flex w-auto max-w-xs flex-col gap-1.5 p-3 text-left text-xs">
                  <span className="break-all font-mono text-[11px] text-muted-foreground select-all">{def.slug}</span>
                  {param?.description && <span className="whitespace-normal text-foreground">{param.description}</span>}
                </PopoverContent>
              </Popover>
            </div>
            <p className="text-xs text-muted-foreground">{def.help}</p>
            {def.slug === SEGMENT_RULES && programsOn && (
              <p className="text-xs text-muted-foreground">
                Not used while programs are on.
              </p>
            )}
            {param?.note && (
              <p className="text-xs text-muted-foreground">
                Team note: {param.note}
              </p>
            )}
          </div>
          {param ? (
            <div className="flex shrink-0 flex-col gap-1.5 sm:items-end">
              {control(def, param, error)}
              {error ? (
                <span
                  id={`${def.slug}-error`}
                  className="text-xs text-destructive"
                >
                  {error}
                </span>
              ) : (
                hint && (
                  <span className="text-xs text-muted-foreground">{hint}</span>
                )
              )}
              {def.kind === "program" &&
                value !== null &&
                value > 0 &&
                !program &&
                programs.length > 0 && (
                  <span className="text-xs text-amber-700 dark:text-amber-300">
                    Program #{value} no longer exists.
                  </span>
                )}
              {program?.fixRequired && (
                <span className="text-xs text-amber-700 dark:text-amber-300">
                  This program needs a fix.
                </span>
              )}
              <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-[11px] text-muted-foreground sm:justify-end">
                <span>
                  Default:{" "}
                  {formatSetting(def, defaultOf(def, param), programName)}
                </span>
                {program && (
                  <a
                    href={href(["pricing", program.id])}
                    className="text-xs underline-offset-2 hover:text-foreground hover:underline"
                  >
                    Open program
                  </a>
                )}
              </span>
            </div>
          ) : (
            <span className="shrink-0 text-xs text-muted-foreground">
              Not set up on this server.
            </span>
          )}
        </div>
        {below && <Warning>{below}</Warning>}
      </div>
    );
  };

  const card = "rounded-xl border border-border bg-card px-4 sm:px-5";

  return (
    <div className="flex flex-col gap-4 pb-20">
      {pilot?.length === 0 && (
        <Warning>
          The pilot list is empty: the price engine changes no prices. Map a
          segment on the{" "}
          <a href={href(["segments"])} className="underline underline-offset-2">
            Segments
          </a>{" "}
          page to add its offers.
        </Warning>
      )}
      {SECTIONS.map(([section, title]) => (
        <section
          key={section}
          className={card}
          aria-labelledby={`settings-${section}`}
        >
          <h2
            id={`settings-${section}`}
            className="pt-4 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
          >
            {title}
          </h2>
          {section === "paid" && (
            // same box in both states, so toggling the switch below does not move it
            <div className="pt-3">
              {paid.blocked ? (
                <Warning>{paid.text}</Warning>
              ) : (
                <Note>{paid.text}</Note>
              )}
            </div>
          )}
          <div className="divide-y divide-border">
            {SETTINGS.filter((def) => def.section === section).map(row)}
            {section === "assignment" && pilot && <PilotOffers ids={pilot} />}
          </div>
        </section>
      ))}

      <Collapsible
        open={advancedOpen}
        onOpenChange={setAdvancedOpen}
        className={card}
      >
        <CollapsibleTrigger className="flex w-full items-center gap-1.5 py-4 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring">
          <ChevronDown
            className={cn(
              "size-3.5 transition-transform",
              advancedOpen ? "" : "-rotate-90",
            )}
          />
          Advanced: caching
          {SETTINGS.some(
            (def) => def.section === "advanced" && def.slug in draft,
          ) && (
            <span className="normal-case tracking-normal text-primary">
              · changed
            </span>
          )}
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="divide-y divide-border border-t border-border">
            {SETTINGS.filter((def) => def.section === "advanced").map(row)}
          </div>
        </CollapsibleContent>
      </Collapsible>

      {(dirty || saved !== null) && (
        <div className="fixed inset-x-0 bottom-0 z-10 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border bg-card px-4 py-3 shadow-lg sm:sticky sm:bottom-3 sm:rounded-xl sm:border sm:bg-card/95 sm:backdrop-blur">
          {dirty ? (
            <>
              <span className="text-xs text-muted-foreground">
                {changes.length > 0 &&
                  `${changes.length} unsaved ${changes.length === 1 ? "change" : "changes"}`}
                {changes.length > 0 && invalid.length > 0 && " · "}
                {invalid.length > 0 && (
                  <span className="text-destructive">
                    Fix{" "}
                    {invalid.length === 1
                      ? "1 value"
                      : `${invalid.length} values`}{" "}
                    to continue
                  </span>
                )}
              </span>
              <span className="flex gap-2">
                <Button variant="ghost" onClick={() => setDraft({})}>
                  Discard
                </Button>
                <Button
                  disabled={invalid.length > 0 || changes.length === 0}
                  onClick={() => setReviewOpen(true)}
                >
                  {changes.length
                    ? `Review changes (${changes.length})`
                    : "Review changes"}
                </Button>
              </span>
            </>
          ) : (
            <span
              className="flex items-center gap-2 text-xs text-foreground"
              role="status"
            >
              <Check className="size-4 text-primary" />
              Saved {saved} {saved === 1 ? "setting" : "settings"}.
            </span>
          )}
        </div>
      )}

      <ActionDialog
        open={reviewOpen}
        title={`Save ${changes.length} ${changes.length === 1 ? "setting" : "settings"}?`}
        description={
          changes.every(idle)
            ? "Saved now, but not used while programs are on."
            : changes.length === 1
              ? "This applies to live pricing as soon as it is saved."
              : "These apply to live pricing as soon as they are saved."
        }
        confirm="Save"
        busy={busy}
        error={saveError}
        disabled={changes.length === 0}
        onConfirm={save}
        onClose={() => {
          setReviewOpen(false);
          setSaveError(null);
        }}
      >
        <ul className="flex flex-col gap-2.5 text-xs">
          {changes.map((change) => {
            const consequence = idle(change)
              ? "Not used now: programs are on. Takes effect if programs are turned off."
              : consequenceOf(change);
            return (
              <li key={change.def.slug} className="flex flex-col gap-0.5">
                <span className="flex flex-wrap items-baseline gap-x-1.5">
                  <span className="font-medium text-foreground">
                    {change.def.label}:
                  </span>
                  <span className="text-muted-foreground line-through decoration-muted-foreground/60">
                    {formatSetting(change.def, change.from, programName)}
                  </span>
                  <span aria-hidden>→</span>
                  <span className="font-medium text-foreground">
                    {formatSetting(change.def, change.to, programName)}
                  </span>
                </span>
                {consequence && (
                  <span
                    className={
                      idle(change)
                        ? "text-muted-foreground"
                        : "text-amber-700 dark:text-amber-300"
                    }
                  >
                    {consequence}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        <div className="flex flex-col gap-1">
          <Input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Why? (shown to the team)"
            aria-label="Note"
            maxLength={1000}
          />
          <span className="text-[11px] text-muted-foreground">
            {note.trim()
              ? changes.length > 1
                ? `This note replaces the team note on all ${changes.length} settings.`
                : "This note replaces the team note on this setting."
              : "Left empty, existing team notes stay as they are."}
          </span>
        </div>
      </ActionDialog>
    </div>
  );
};
