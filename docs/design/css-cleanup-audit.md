# CSS cleanup audit — second CSS commit (post-split)

> **Status:** The zero-rule-change split landed first (commit `a3f6bae`; source concatenation + built CSS byte-identical, UI QA 20/20 strict). The second cleanup commit removes confirmed dead classes and safe duplicate rules from this audit; the two cascade-ordering bugs (`.chat` max-height media rule before base `.chat`; reduced-motion block before later base rules) are recorded as follow-ups, not behavior changes in this commit. Snapshot line numbers below refer to the pre-split `src/index.css`; match selector text in the split `src/styles/*` files.

**Scope:** pre-split snapshot `/tmp/opencode/index-prefix-split.css` (5,001 lines, exact copy of `src/index.css` before the zero-change split) checked against all `src/**/*.tsx`, `src/**/*.ts`, and `index.html` (dead-token spot-check also against `electron/`, `scripts/`). All snapshot line numbers below refer to that file; match selector text when porting to the split files. No source/CSS files were modified for this audit.

**Method (verified, not estimated):** Python brace-aware CSS parser extracted 727 rules / 487 distinct class tokens; selector lists were split at top-level commas. Every class token was matched in source with a token-boundary regex (so `crew-list` does **not** match `start-crew-list`). Dynamic construction was checked separately by extracting template-literal prefixes (`foo--${...}`), ternary string literals, `classList`, `querySelector`, and `data-*` attributes. Duplicate declaration sets were compared both order-insensitively and in original order. Results: 467 classes matched a literal token, 8 matched only through a dynamic prefix, 12 have zero references anywhere.

---

## 1. Dead / likely-unused class selectors

**Result: 12 dead class names (all high confidence), across 16 rules / selector entries.** No false positives remain.

| Class(es) | Snapshot line(s) & selector(s) | Confidence | Evidence / caveat |
|---|---|---|---|
| `crew-btn`, `crew-btn--active`, `crew-btn__avatar`, `crew-btn__name` | L780 `.crew-btn`, L795 `.crew-btn:hover`, L799 `.crew-btn--active`, L803 `.crew-btn__avatar`, L816 `.crew-btn__name` | High | Zero tokens or prefixes in source. Crew switcher now uses `.crew-tile*` (`SidebarCrews.tsx:69-101`). |
| `crew-actions` | L839 `.crew-actions`, L844 `.crew-actions .room-new-btn` | High | Zero refs; live container is `.crew-tiles`. `crew-${...}` in `src/lib/crews.ts` generates crew IDs / room slugs, **not** class names. |
| `crew__leave` | L822 `.crew__leave`, L834 `.crew__leave:hover` | High | Zero refs. Live leave control is `.crew-tile--leave` (`SidebarCrews.tsx:101`). |
| `invite-copy` | L1715 `.invite-copy` | High | Zero refs. |
| `name-edit-btn` | L1719 `.name-edit-btn` | High | Zero refs. **Do not confuse** with live `.name-edit__btn` (L1710, used in `SidebarHeader.tsx:98,103`). |
| `room-new-btn` | L3544 `.room-new-btn`; L844 `.crew-actions .room-new-btn` | High | Zero refs; both base rule and dead compound selector can go. |
| `sidebar__footer` | L656 `.sidebar__footer`, L664 `.sidebar__footer .btn`, L672 `.sidebar__footer > :last-child` | High | Zero refs; current footer/actions use `.sidebar__controls` / `.controls-card__*`. |
| `crew-list` *(not on reviewer list)* | L764 `.crew-list`; L1370 member of grouped `scrollbar-width: none`; L1379 member of grouped `::-webkit-scrollbar` | High | Zero refs; only `start-crew-list` exists (`StartScreen.tsx:97`). Remove only the `.crew-list` selector from L1370/L1379, keeping the other selectors. |
| `crew-row` *(not on reviewer list)* | L774 `.crew-row` | High | Zero refs; live class is `.agents-room__crew-row` (`AgentsRoom.tsx:962`). |

**Reviewer-list verification:** all seven named classes — `crew-btn`, `crew-actions`, `crew__leave`, `invite-copy`, `name-edit-btn`, `room-new-btn`, `sidebar__footer` — are **truly dead** (0 false positives). The audit found two more: `crew-list` and `crew-row`.

### Dynamically referenced classes that are LIVE — do not remove

| Class(es) | Snapshot line(s) | How constructed in source |
|---|---|---|
| `connections__banner--ok`, `--warn`, `--error` (+ `...--{tone} .connections__banner-icon`) | L2473/2478/2483; icons L2499/2503/2507 | Template `connections__banner--${tone}` in `ConnectionsSavedList.tsx:175`, `ConnectionForm.tsx:101`, `AgentsRoom.tsx:917`; `DoneTone = "ok" \| "warn" \| "error"` (`AgentsRoom.tsx:66`). Literal `--pending` (L2488) is also live. |
| `connections__inline-status--ok`, `--warn`, `--error` | L2839, L2843, L2847 | Template `connections__inline-status--${modelsTone}` (`ConnectionModelStep.tsx:104`); state union at `useConnectionForm.ts:81`. |
| `agents-room__model-tag--free`, `--paid` | L4581, L4586 | Template `agents-room__model-tag--${m.free}` (`AgentsRoom.tsx:849`); `ModelFreeClass = "free" \| "paid" \| "unknown"` (`modelPrefs.ts:11`). No `--unknown` rule exists; base `.agents-room__model-tag` (L4571) covers it. |
| `mictest__bar--speaking` | L1579 | DOM `classList.toggle("mictest__bar--speaking", ...)` in `MicTester.tsx:175` (literal token, not JSX `className`). |

Also keep JS-driven state/attribute selectors and ternary-literal state modifiers even though they are not in static `className="..."` strings: `.controls__live[data-on='true']` (L1129, L1875; driven by `data-on` in `ControlBar.tsx:74`), and the 41 BEM modifiers emitted inside template ternaries (e.g. `channel--active`, `crew-tile--active`, `chat--dragover`, `chat__msg--self`, `stage--tiles`, `shell--collapsed`, `volmeter--speaking`, `connections__switch--on`, `settings-nav-btn--active`, `codepanel__tab--active`, `agents-room__fav-btn--on`, `agents-room__model-pick--active`, `stage__tile-frame--ready`). All 41 were verified as exact literal tokens in source; a naive scan that only reads static `className="..."` would flag them incorrectly. Theme tokens `:root[data-theme="light"]` / `:root[data-accent="..."]` are also JS-driven (`theme.ts:74`, `accent.ts:157`).

---

## 2. Duplicate declaration blocks

**Counts:** 57 distinct declaration-set groups shared by ≥2 rules (order-insensitive). Of these, **27 groups have ≥2 declarations** and **14 groups have ≥3 identical declarations** (41 rules, listed below). The other 43 groups are trivial 1–2 declaration duplicates (not enumerated). Five of the 14 groups differ only in declaration order (groups 4, 5, 7, 9, 14), meaning declaration order is not currently consistent.

| # | Declarations (identical) | Rules / snapshot lines | Candidate merge suggestion |
|---|---|---|---|
| 1 | 7 decls: pill badge (`padding .05rem .5rem`, border, radius 999px, bg elevated, dim text, .72rem, 700) | L2313 `.connections__count`; L4087 `.agents-room__count` | Group selectors in one rule; disjoint live elements. |
| 2 | 7 decls: wrap row (`flex`, center, gap .45, wrap, padding `.3rem .2rem`, .82rem, dim) | L3742 `.codepanel__repo`; L3820 `.codepanel__hotrow` | Group selectors; same component family. |
| 3 | 4 decls: section head (`flex`, center, space-between, gap .5rem) | L433 `.sidebar__header-row`; L557 `.sidebar__section-head`; L1671 `.sound-event-row`; L2297 `.connections__section-head`; L4073 `.agents-room__section-head` | Group all five (or shared utility). Near-dupe `.connections__form-head` L2627 is identical plus `flex-wrap: wrap`. |
| 4 | 4 decls: flex wrap row (`flex`, center, gap .45, wrap) | L1166 `.sidebar__you`; L2908 `.connections__actions-row`; L4176 `.agents-room__row-actions`; L4200 `.agents-room__model-row` | For `.sidebar__you`, fold `flex-wrap: wrap` into its base rule at L518 and delete L1166; group remaining three if desired. |
| 5 | 4 decls: accent primary (`linear-gradient` bg, transparent border, `--btn-text`, weight 600) | L364 `.gate-mode__btn--active`; L390 `.btn--primary`; L1923 `.ctrl--pinned` | Group selectors; identical declarations, different element families. |
| 6 | 4 decls: identity row (`flex`, center, gap .55rem, min-width 0) | L924 `.brand-lockup`; L4146 `.agents-room__identity`; L4265 `.agents-room__crew-info` | Group selectors. |
| 7 | 4 decls: flex wrap row (`flex`, center, gap .5rem, wrap) | L2826 `.connections__row-inline`; L4288 `.agents-room__ask-form`; L4329 `.agents-room__ask-meta` | Group selectors. |
| 8 | 4 decls: meter fill (`block`, height 100%, bg `#6b7f76`, `transition: width .12s linear`) | L1535 `.member__meter > i`; L1944 `.volmeter > i` | Group selectors, **but** note reduced-motion block at L1122 is earlier and currently overridden by these rules; coordinate with §3 reorder. |
| 9 | 4 decls: flex wrap row (`flex`, center, gap .4rem, wrap) | L3833 `.codepanel__tabs`; L4742 `.landing-actions` | Group selectors. |
| 10 | 3 decls: ellipsis (`overflow hidden`, `text-overflow ellipsis`, `white-space nowrap`) | L816 `.crew-btn__name` (dead), L1146 `.member__name`, L2170 `.mention-suggestion__name`, L3751 `.codepanel__repo-status`, L3795 `.codepanel__branch-name`, L4825 `.landing-file-path`, L4835 `.landing-commits li` | Remove dead L816 first, then group the 6 live selectors. |
| 11 | 3 decls: grid stack (`grid`, gap .35rem, margin-top .55rem) | L1605 `.audio-filters`; L1665 `.sound-events` | Group selectors. |
| 12 | 3 decls: column form (`flex`, column, gap .55rem) | L2606 `.connections__form`; L4068 `.agents-room__section` | Group selectors. |
| 13 | 3 decls: inline row (`flex`, center, gap .45rem) | L2661 `.connections__step-head`; L3941 `.connections__note--free` | Group selectors. |
| 14 | 3 decls: muted hint (`margin 0`, .78rem, dim) | L3855 `.codepanel__hotnote`; L4798 `.landing-hint` | Group selectors. |

Worthwhile near-dupes not in the 14 (≥4 common declarations, one extra): `.stage__frame--transport` L1799 vs `.presence-frame` L3516 (extra `min-height: 2px`); `.connections__form-head` L2627 vs the section-head group in #3 (extra `flex-wrap: wrap`); `.connections__row-head` L2348 vs `.chat__genhead` L3118 (extra `flex-wrap: wrap`); `.connections__row-title` L2356 vs `.codepanel__tabs`/`.landing-actions` (extra `min-width: 0`).

**Cascade caution for merges:** moving a selector into a grouped rule located at another line can change which rule wins for selectors that appear in multiple rules (especially responsive/reduced-motion overrides). Groups with single-rule selectors (1, 2, 9, 11, 12, 13, 14) are the safest; check groups 3/5/6 where an element can carry multiple classes before relocating them.

---

## 3. Repeated / scattered overrides

67 exact selector strings appear in ≥2 rules (includes repeated `:root[data-accent]` token blocks and `@keyframes` `from`/`to`). Key layout selectors:

| Selector | Snapshot lines & context | Analysis / cascade note |
|---|---|---|
| `.sidebar` | L415 base; L1373 base (grouped `scrollbar-width: none`); L2003 `@media (max-height: 720px)`; L3605 `@media (max-width: 700px)` | Base sets `scrollbar-width: thin`; L1373 later overrides to `none` (same specificity; order-dependent but current effective value is `none`). Fold `none` into L415. Max-height and max-width blocks are after base and win correctly. |
| `.chat` | L2020 `@media (max-height: 720px)`; L2030 base; L3577 `@media (max-width: 700px)` | **Cascade bug:** the max-height media rule (padding/gap) is **before** the base `.chat` rule, same specificity, so base always wins at ≤720px height. Move max-height block after base or merge. Max-width L3577 is later and wins. |
| `.stage-row` | L1965 base; L1997 `@media (max-width: 1100px)`; L3572 `@media (max-width: 700px)` | Correct order (narrower later; at ≤700px L3572 wins over L1997). `.shell--collapsed .stage-row` also repeated at L465 base / L3584 max-width 700 (later wins, higher specificity anyway). |
| `.shell` | L408 base (`280px 1fr`); L3600 `@media (max-width: 700px)` (`1fr`) | Correct order; responsive. |
| `.stage` | L1736 base; L2012 `@media (max-height: 720px)` | Correct order. |
| `.controls` | L1849 base; L2016 `@media (max-height: 720px)` | Correct order. |
| `.sidebar--rail`, `.rail-channels`, `.stage__frame` | L469/L3588; L504/L3593; L1768/L3612 | Base before max-width 700 media; correct responsive pairs. |
| `.shell__main` | L1729 base; L4982 base (`position: relative`) | Same specificity, non-conflicting props; merge into L1729 and delete L4982 (safe, no override overlap). |
| `.sidebar__you` | L518 base; L1166 base | L1166 repeats `display/flex`, `align-items`, `gap` with identical values and adds `flex-wrap: wrap`; merge into L518, delete L1166. |
| `.chat__send` | L2243 (`padding`); L3097 (`flex: 1`) | Non-conflicting; merge. |
| `.connections__provider` | L2733 base (already contains `position: relative`); L3933 (`position: relative` only) | L3933 is **fully redundant**; delete. |
| `.chat__messages`, `.member-list`, `.start-panel`, `.settings-scroll` | Base rules L2045/L733/L1410/L1328 vs grouped scrollbar rule L1373 | Scrollbar rule is non-conflicting except `.settings-scroll` already declares `scrollbar-width: none` at L1328 (duplicate). Could drop redundant members after consolidating. |
| `:root[data-accent="…"]` (15 accents) | L25-107 palette definitions; L123-152 `--btn-text`/`--accent-text` token definitions | Same selectors/specificity repeated; later one-property blocks are intentional overrides for button/label text contrast. Safe to fold tokens per accent only if exact declaration order/values are preserved. `:root[data-theme="light"]` also appears at L109 and L153 (`--danger` override). |

**Reduced-motion ordering hazard:** the `@media (prefers-reduced-motion: reduce)` block at L1098-1138 appears **before** later base rules, so these overrides are currently ineffective (base later re-enables motion): `.accent-swatch` (L1107 vs base transition L1185), `.accent-swatch:hover` (L1111 vs L1200), `.member__meter > i` (L1122 vs L1535), `.volmeter > i` (L1122 vs L1944), `.stage__idle` (L1129 vs animation L1742), `.controls__live[data-on='true']` (L1129 vs animation L1875). Working reduced-motion rules are those whose base rule precedes L1098 (`.btn` L372, `.ctrl--live .crow-badge` L1085, `.ctrl--speaking .crow-badge` L1093, `.ctrl.ctrl--icon::after` L1050, `.gate__glow` L242, `.gate__panel` L263). Moving the reduced-motion block to the end of the cascade (or duplicating after bases) is a behavior fix, not a zero-visual change; coordinate with the split so file ordering does not silently change these.

**Split hazard:** the split must preserve original rule order or these same-specificity overrides change: `.chat` media-before-base, the reduced-motion block vs later bases, `.sidebar` scrollbar rule, and the `:root[data-accent]` token overrides. Grouping all responsive/reduced-motion rules at the end of their new files is safer only after intentionally normalizing the order above.

---

## 4. Recommended second-commit cleanup plan

Keep each batch independently reviewable; after every batch run `npm run build`, `npm run lint`, `npm run test`, and `npm run qa:ui:run` (or `node scripts/ui-qa.mjs --only <id>` for targeted checks). Pixel baselines live under `scripts/ui-qa/baselines/`.

1. **Batch 1 — remove dead selectors (very low risk, expected zero visual diff).**
   Delete rules/selector members in §1: `crew-btn*` (L780/795/799/803/816), `crew-actions` (L839/844), `crew__leave` (L822/834), `invite-copy` (L1715), `name-edit-btn` (L1719), `room-new-btn` (L3544 and compound at L844), `sidebar__footer` (L656/664/672), `crew-list` (L764 plus members at L1370/L1379), `crew-row` (L774). Do **not** touch `.name-edit__btn` or `.crew-tile--leave`.  
   QA: all scenarios should pass with zero baseline diff; especially `onboarding-start-create-crew` (crew tiles/sidebar), `settings-panels-1440x900`, `build-room-create-room-1440x900`, `code-room-1440x900`, and visual baselines.

2. **Batch 2 — safe duplicate merges (low risk).**
   - Delete fully redundant `.connections__provider` L3933.
   - Merge same-selector non-conflicting/duplicate rules: `.shell__main` L4982 → L1729; `.sidebar__you` L1166 → L518 (add `flex-wrap: wrap`); `.chat__send` L3097 → L2243; optionally fold `.sidebar` `scrollbar-width: none` into L415.
   - Group cross-selector duplicates in groups 1, 2, 9, 11, 12, 13, 14, 10 (after dropping dead L816), plus 3/4/5/6/7/8 only after confirming no element carries two selectors and no intervening override matters.
   - Leave the reduced-motion/meter group (8) until Batch 3 or keep it as-is to avoid masking the ordering bug.  
   QA: same full suite; watch visual baselines `visual-chat-cards-1440x900`, `visual-settings-appearance-1440x900`, `visual-code-panel-1440x900`, `stage-light-1440x900`, and geometry scenarios `stage-stack-1440x900`, `stage-tiles-1440x900`, `stage-stack-1180x760`, `stage-narrow-1024x768`.

3. **Batch 3 — override/cascade consolidation (medium risk, intentional behavior fixes).**
   - Move `@media (max-height: 720px)` `.chat` rule after base `.chat`, or merge its padding/gap into a correctly ordered block.
   - Move the `prefers-reduced-motion` block after all base declarations it overrides (or add equivalent late overrides); verify with OS reduced-motion enabled manually and with QA viewports.
   - Consolidate the 15 repeated `:root[data-accent]` / `:root[data-theme]` token blocks while preserving exact token precedence.
   - Optionally fold remaining responsive duplicate blocks into one section at the end of each split file, preserving the order rules above.  
   QA: rerun all UI QA scenarios and all six visual baselines (`visual-chat-cards-1440x900`, `visual-settings-appearance-1440x900`, `visual-code-panel-1440x900`, `stage-light-1440x900`, `stage-stack-1440x900`, `stage-tiles-1440x900`), plus `stage-stack-1180x760`, `stage-narrow-1024x768`, `settings-panels-1440x900`, `light-theme-stage-1440x900`. Expect baseline diffs only if reduced-motion / short-height rendering is actually checked; otherwise assert DOM geometry unchanged.

4. **Do not remove — JS/dynamic contract list:** the 8 dynamic-prefix classes in §1 (`connections__banner--ok/warn/error`, `connections__inline-status--ok/warn/error`, `agents-room__model-tag--free/paid`, plus their icon descendants), `.mictest__bar--speaking` (L1579, `classList.toggle`), `.controls__live[data-on='true']` (data-attribute state), the 41 ternary-literal BEM state modifiers, and the JS-driven theme/accent token selectors.
