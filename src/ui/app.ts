import type { Anchor, Comment, ContentType, ReviewDoc } from "../types.ts";
import { isQuoteAnchor, isVisualType } from "../types.ts";
import { store, newDoc } from "../store/store.ts";
import { setBlockedHandler } from "../store/db.ts";
import { fingerprint, type SourceContent } from "../content/source.ts";
import { textBlocks } from "../content/text-core.ts";
import {
  rendererFor,
  CONTENT_LABEL,
  CONTENT_ACCEPT,
  contentTypeFromFilename,
  titleFromFilename,
} from "../content/registry.ts";
import { applyHighlights, flashHighlight } from "../highlight/apply.ts";
import { QuoteIndex } from "../anchor/quote-match.ts";
import {
  anchorAt,
  anchorFromSelection,
  anchorForBlock,
  anchorForCodeLine,
  blockOf,
  type AnchorDraft,
} from "../anchor/create.ts";
import { VisualController } from "../visual/controller.ts";
import { anchorLabel, isCodeAnchor } from "../anchor/label.ts";
import { exportMarkdown } from "../export/markdown.ts";
import { exportJson, importJson, jsonOmitsSource, keepLocalSource } from "../export/json.ts";
import { downloadText, pickFile, pickFolder } from "../util/file.ts";
import { el, clear, isPhone, truncate, safeName } from "./dom.ts";
import {
  openCommentModal,
  openTextModal,
  confirmDialog,
  noticeDialog,
  openChoice,
  showToast,
  commentBadges,
  openLayer,
  openModalShell,
  openPrompt,
  openImageLightbox,
} from "./overlays.ts";

export class App {
  private root: HTMLElement;
  private docEl!: HTMLElement;
  private listEl!: HTMLElement;
  private roundsEl!: HTMLElement;
  private warnEl!: HTMLElement;
  private storageEl!: HTMLElement;
  private countEl!: HTMLElement;
  private typeBadge!: HTMLElement;
  private toolbar!: HTMLElement;
  private lastRange: Range | null = null;
  private debug = localStorage.getItem("ml.debug") === "1";
  /** Visual-mode driver; null while a text document is open. */
  private visual: VisualController | null = null;
  /** What the visual surface currently shows — see surfaceKey(). */
  private mountedKey: string | null = null;
  /** Settles once the latest render has reached the visual surface. */
  private visualReady: Promise<void> = Promise.resolve();
  /** Position flags the sidebar was last drawn with. */
  private shownFlags = "";
  private visualTools!: HTMLElement;
  private pinBtn!: HTMLButtonElement;
  private scriptsBtn!: HTMLButtonElement;
  private zoomLabel!: HTMLElement;
  /** object URLs for comment screenshot thumbnails, cached per comment id so
   *  they aren't recreated (and leaked) on every sidebar re-render. */
  private thumbUrls = new Map<string, string>();

  constructor(root: HTMLElement) {
    this.root = root;
    this.buildShell();
    this.wireSelection();
    this.wireDocEvents();
    store.subscribe(() => this.render());
    store.onSaveError((err) => this.showStorageProblem(err && saveFailureMessage(err)));
  }

  private showStorageProblem(message: string | null): void {
    this.storageEl.hidden = !message;
    this.storageEl.textContent = message ?? "";
  }

  // ── shell ──────────────────────────────────────────────────────────────
  private buildShell(): void {
    this.docEl = el("article", { id: "ml-doc", class: "ml-doc" });
    this.listEl = el("div", { id: "ml-comment-list", class: "ml-list" });
    this.roundsEl = el("div", { class: "ml-rounds" });
    this.warnEl = el("div", { class: "ml-warning", hidden: true });
    this.storageEl = el("div", { class: "ml-storage-error", hidden: true, role: "alert" });
    this.countEl = el("span", { class: "ml-count" });
    this.typeBadge = el("span", { class: "ml-type-badge ml-type-badge--bar" });
    this.pinBtn = el("button", { class: "ml-btn ml-btn--sm", textContent: "📌 위치 핀" });
    this.pinBtn.addEventListener("click", () => this.togglePinMode());
    this.scriptsBtn = el("button", { class: "ml-btn ml-btn--sm", textContent: "⚡ 스크립트" });
    this.scriptsBtn.addEventListener("click", () => void this.toggleScripts());
    this.zoomLabel = el("span", { class: "ml-zoom-lvl" }, ["100%"]);
    this.visualTools = el("div", { class: "ml-visual-tools", hidden: true }, [
      this.pinBtn,
      this.scriptsBtn,
      el("button", { class: "ml-btn ml-btn--sm", textContent: "−", onclick: () => void this.changeZoom(-0.15) }),
      this.zoomLabel,
      el("button", { class: "ml-btn ml-btn--sm", textContent: "＋", onclick: () => void this.changeZoom(0.15) }),
    ]);
    this.toolbar = el("div", { class: "ml-seltoolbar", hidden: true }, [
      el("button", { class: "ml-btn ml-btn--primary ml-btn--sm", textContent: "💬 코멘트" }),
    ]);
    // Keep the text selection alive when pressing the toolbar button.
    this.toolbar.addEventListener("mousedown", (e) => e.preventDefault());
    this.toolbar.addEventListener("click", () => this.createInlineFromSelection());

    const topbar = el("header", { class: "ml-topbar" }, [
      el("div", { class: "ml-brand" }, ["📝 마크리뷰", this.typeBadge]),
      this.roundsEl,
      this.visualTools,
      el("div", { class: "ml-actions" }, [
        this.actionBtn("📁 문서", () => this.openDocPanel()),
        this.actionBtn("원문 편집", () => this.editSource()),
        this.actionBtn("🔁 원문 교체", () => this.replaceSourceFile()),
        this.actionBtn("📂 파일 열기", () => this.openContentFile()),
        this.actionBtn("📁 폴더 열기", () => this.openContentFolder()),
        this.actionBtn("⬇ .review.md", () => this.exportMd()),
        this.actionBtn("⬇ json", () => this.exportJsonFile()),
        this.actionBtn("⬆ json", () => this.importJsonFile()),
        this.actionBtn("🆔 ID", () => this.toggleDebug()),
        this.actionBtn("초기화", () => this.reset(), "ml-btn--danger"),
      ]),
    ]);

    const docPane = el("section", { class: "ml-doc-pane" }, [this.warnEl, this.docEl]);
    const sidebar = el("aside", { class: "ml-sidebar" }, [
      el("div", { class: "ml-sidebar-head" }, [el("span", {}, ["코멘트 "]), this.countEl]),
      this.listEl,
    ]);
    const main = el("main", { class: "ml-main" }, [docPane, sidebar]);

    clear(this.root);
    this.root.append(topbar, this.storageEl, main, this.toolbar);
  }

  private actionBtn(label: string, onClick: () => void, extra = ""): HTMLElement {
    return el("button", { class: `ml-btn ml-btn--sm ${extra}`, textContent: label, onclick: onClick });
  }

  async start(): Promise<void> {
    let blocked = false;
    setBlockedHandler(() => {
      blocked = true;
      this.showStorageProblem(
        "다른 탭에 열린 이전 버전의 마크리뷰가 저장소를 쓰고 있습니다. 그 탭을 닫으면 이어서 열립니다.",
      );
    });
    await store.init();
    if (blocked) this.showStorageProblem(null);
    this.render();
  }

  // ── render loop ─────────────────────────────────────────────────────────
  /**
   * Two document modes share everything except how the document is drawn:
   *  - text (markdown): the app renders it and highlights inline with <mark>.
   *  - visual (html/pdf): the document keeps its own rendering; comments are
   *    painted on an overlay so the original layout is never mutated.
   */
  render(): void {
    const type = store.doc.contentType;
    this.typeBadge.textContent = CONTENT_LABEL[type] ?? "MD";
    this.renderRounds();
    this.updateModeUi();

    if (isVisualType(type)) {
      this.renderSidebar();
      this.showAnchorWarning();
      this.visualReady = this.renderVisual();
      return;
    }

    this.teardownVisual();
    rendererFor(type)(this.docEl, store.doc.sourceText);
    applyHighlights(this.docEl, store.doc.comments);
    this.docEl.classList.toggle("ml-debug", this.debug);
    this.injectBlockHandles();
    // After highlighting: that pass is what decides each card's position badge.
    this.renderSidebar();
    this.showAnchorWarning();
  }

  private showAnchorWarning(): void {
    const { orphaned, uncertain } = countPositions(store.doc.comments);
    const parts = [
      orphaned > 0 ? `${orphaned}개 코멘트가 위치를 잃었습니다` : "",
      uncertain > 0 ? `${uncertain}개 코멘트는 붙은 위치가 맞는지 확인이 필요합니다` : "",
    ].filter(Boolean);
    this.warnEl.hidden = parts.length === 0;
    this.warnEl.textContent = `⚠️ 원문 변경으로 ${parts.join(" · ")}`;
    this.warnEl.title = `sourceHash: ${store.doc.sourceHash}`;
  }

  /** The visual surface re-derived every comment's position flags. */
  private onTracked(): void {
    if (positionFlags(store.doc.comments) !== this.shownFlags) this.renderSidebar();
    this.showAnchorWarning();
  }

  // ── visual mode ─────────────────────────────────────────────────────────
  /**
   * Mount the visual surface once per document version, then only push comment
   * updates — remounting on every store change would reload the iframe /
   * re-render every PDF page and lose scroll position.
   */
  private async renderVisual(): Promise<void> {
    const doc = store.doc;
    if (!this.visual) {
      this.visual = new VisualController(this.docEl, {
        onCreateQuote: (anchor, quote, screenshot) =>
          void this.createFromAnchor({ anchor, quote }, "인라인 코멘트", screenshot),
        onCreatePoint: (anchor, near, screenshot) =>
          void this.createFromAnchor(
            { anchor, quote: near },
            near ? "이 위치에 코멘트" : "이 위치에 코멘트 (텍스트 없음)",
            screenshot,
          ),
        onActivate: (c) => this.openCommentLayer(c),
        onTracked: () => this.onTracked(),
      });
    }

    const key = surfaceKey(doc);
    if (this.mountedKey !== key) {
      this.mountedKey = key;
      try {
        // Superseded by a newer mount: that one owns the screen now.
        if (!(await this.visual.mount(doc, doc.comments))) return;
      } catch (err) {
        this.mountedKey = null;
        this.docEl.replaceChildren(
          el("div", { class: "ml-empty" }, [`문서를 열지 못했습니다: ${(err as Error).message}`]),
        );
      }
      this.updateModeUi();
      return;
    }
    this.visual.setComments(doc.comments);
  }

  private teardownVisual(): void {
    this.visual?.teardown();
    this.visual = null;
    this.mountedKey = null;
  }

  /** Show pin-mode / zoom / scripts controls only where they apply. */
  private updateModeUi(): void {
    const visual = isVisualType(store.doc.contentType);
    this.visualTools.hidden = !visual;
    if (!visual) return;
    this.pinBtn.classList.toggle("ml-btn--primary", this.visual?.isPinMode() ?? false);
    this.pinBtn.textContent = this.visual?.isPinMode() ? "📌 위치 핀: 켬" : "📌 위치 핀";
    this.zoomLabel.textContent = `${Math.round((this.visual?.zoom() ?? 1) * 100)}%`;

    // Script execution is an HTML-only concern (a PDF has none).
    const on = store.doc.allowScripts === true;
    this.scriptsBtn.hidden = store.doc.contentType !== "html";
    this.scriptsBtn.textContent = on ? "⚡ 스크립트: 켬" : "⚡ 스크립트";
    this.scriptsBtn.classList.toggle("ml-btn--primary", on);
  }

  /**
   * JS-rendered projects (React/Vue build output) are an empty shell until their
   * scripts run — but a scripted same-origin frame can reach this app's data, so
   * enabling it is an explicit, per-document decision.
   */
  private async toggleScripts(): Promise<void> {
    const turningOn = store.doc.allowScripts !== true;
    if (turningOn) {
      const ok = await confirmDialog(
        "이 문서의 자바스크립트를 실행할까요?\n\n" +
          "React/Vue 빌드 결과처럼 JS가 그리는 화면을 보려면 필요합니다.\n" +
          "다만 실행된 스크립트는 이 앱의 저장 데이터에 접근할 수 있으니, " +
          "본인이 만든 프로젝트에만 사용하세요.",
      );
      if (!ok) return;
    }
    // Part of surfaceKey(), so this remounts: sandbox only takes effect on load.
    store.setAllowScripts(turningOn);
  }

  private togglePinMode(): void {
    if (!this.visual) return;
    this.visual.setPinMode(!this.visual.isPinMode());
    this.updateModeUi();
  }

  private async changeZoom(delta: number): Promise<void> {
    if (!this.visual) return;
    await this.visual.setZoom(this.visual.zoom() + delta);
    this.updateModeUi();
  }

  private injectBlockHandles(): void {
    for (const block of Array.from(this.docEl.children) as HTMLElement[]) {
      block.style.position = "relative";
      const handle = el("button", { class: "ml-block-handle", title: "이 블록에 코멘트" });
      handle.setAttribute("aria-label", "이 블록에 코멘트");
      handle.addEventListener("click", (e) => {
        e.stopPropagation();
        void this.createFromAnchor(anchorForBlock(block), "블록에 코멘트");
      });
      block.prepend(handle);
    }
  }

  private renderRounds(): void {
    clear(this.roundsEl);
    for (const r of store.doc.rounds) {
      const active = r.id === store.doc.activeRound;
      const count = store.doc.comments.filter((c) => c.round === r.id).length;
      this.roundsEl.append(
        el("button", {
          class: `ml-round ${active ? "ml-round--active" : ""}`,
          textContent: `${r.label} · ${count}`,
          onclick: () => store.setActiveRound(r.id),
          dataset: { round: r.id },
        }),
      );
    }
    this.roundsEl.append(
      el("button", { class: "ml-round ml-round--new", textContent: "＋ 새 라운드", onclick: () => store.addRound() }),
    );
  }

  private renderSidebar(): void {
    clear(this.listEl);
    const comments = store.doc.comments;
    this.shownFlags = positionFlags(comments);
    this.countEl.textContent = `${comments.length}개`;
    if (comments.length === 0) {
      this.listEl.append(el("div", { class: "ml-empty" }, ["선택하거나 블록/줄을 눌러 코멘트를 추가하세요."]));
      return;
    }
    for (const round of store.doc.rounds) {
      const inRound = comments
        .filter((c) => c.round === round.id)
        .sort((a, b) => a.ref.localeCompare(b.ref, undefined, { numeric: true }));
      if (inRound.length === 0) continue;
      this.listEl.append(
        el("div", { class: "ml-round-head", dataset: { round: round.id } }, [round.label]),
      );
      for (const c of inRound) this.listEl.append(this.commentCard(c));
    }
  }

  private commentCard(c: Comment): HTMLElement {
    const head = el("div", { class: "ml-card-head" }, [
      el("span", { class: "ml-card-ref", dataset: { round: c.round } }, [c.ref]),
      el("span", { class: "ml-card-type" }, [anchorLabel(c.anchor)]),
      ...commentBadges(c),
    ]);
    const quote = el(
      "div",
      { class: isCodeAnchor(c.anchor) ? "ml-card-quote ml-card-quote--code" : "ml-card-quote" },
      [truncate(c.quote, 80)],
    );
    const thumb = this.thumbUrl(c);
    const body = el("div", { class: "ml-card-body" }, [c.body || "(내용 없음)"]);
    const actions = el("div", { class: "ml-card-actions" }, [
      ...(c.uncertain
        ? [el("button", { class: "ml-btn ml-btn--xs ml-btn--primary", textContent: "위치 맞음", onclick: (e: Event) => { e.stopPropagation(); this.confirmPosition(c); } })]
        : []),
      el("button", { class: "ml-btn ml-btn--xs", textContent: "편집", onclick: (e: Event) => { e.stopPropagation(); void this.editComment(c); } }),
      el("button", {
        class: "ml-btn ml-btn--xs",
        textContent: c.status === "resolved" ? "다시 열기" : "해결",
        onclick: (e: Event) => { e.stopPropagation(); this.toggleStatus(c); },
      }),
      el("button", { class: "ml-btn ml-btn--xs ml-btn--danger", textContent: "삭제", onclick: (e: Event) => { e.stopPropagation(); void this.deleteComment(c); } }),
    ]);

    const children = thumb
      ? [head, el("img", { class: "ml-card-thumb", src: thumb, onclick: (e: Event) => { e.stopPropagation(); openImageLightbox(thumb); } }), quote, body, actions]
      : [head, quote, body, actions];
    const card = el(
      "div",
      { class: `ml-card ${c.status === "resolved" ? "ml-card--resolved" : ""} ${c.orphaned ? "ml-card--orphan" : ""} ${c.uncertain ? "ml-card--uncertain" : ""}`, dataset: { commentId: c.id } },
      children,
    );
    card.addEventListener("click", () => {
      if (c.orphaned) return;
      flashHighlight(this.docEl, c.id);
      this.visual?.select(c.id);
    });
    return card;
  }

  // ── selection toolbar ─────────────────────────────────────────────────
  private wireSelection(): void {
    const update = () => {
      if (isVisualType(store.doc.contentType)) return this.hideToolbar();
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return this.hideToolbar();
      const range = sel.getRangeAt(0);
      if (!this.docEl.contains(range.commonAncestorContainer)) return this.hideToolbar();
      const b1 = blockOf(range.startContainer);
      const b2 = blockOf(range.endContainer);
      if (!b1 || b1 !== b2) return this.hideToolbar();
      this.lastRange = range.cloneRange();
      const rect = range.getBoundingClientRect();
      this.showToolbar(rect);
    };
    document.addEventListener("selectionchange", () => {
      // Defer so getBoundingClientRect reflects the final selection.
      window.setTimeout(update, 0);
    });
    document.addEventListener("scroll", () => this.hideToolbar(), true);
  }

  private showToolbar(rect: DOMRect): void {
    if (rect.width === 0 && rect.height === 0) return this.hideToolbar();
    this.toolbar.hidden = false;
    const pad = 8;
    const btnH = 44;
    // Place the bubble BELOW the selection (avoids the mobile selection handles /
    // magnifier that sit above it); flip above only if it would clip the bottom.
    let top = rect.bottom + 8;
    if (top + btnH > window.innerHeight - pad) top = Math.max(pad, rect.top - btnH);
    let left = rect.left + rect.width / 2 - 50;
    left = Math.max(pad, Math.min(left, window.innerWidth - 110));
    this.toolbar.style.top = `${top}px`;
    this.toolbar.style.left = `${left}px`;
  }

  private hideToolbar(): void {
    this.toolbar.hidden = true;
  }

  private createInlineFromSelection(): void {
    const range = this.lastRange;
    this.hideToolbar();
    if (!range) return;
    const created = anchorFromSelection(range);
    window.getSelection()?.removeAllRanges();
    if (!created) return;
    void this.createFromAnchor(created, isCodeAnchor(created.anchor) ? "코드에 코멘트" : "인라인 코멘트");
  }

  // ── document delegated events (gutter clicks, mark taps) ────────────────
  private wireDocEvents(): void {
    this.docEl.addEventListener("click", (e) => {
      const target = e.target as HTMLElement;
      const gutterLine = target.closest<HTMLElement>(".ml-gutter-line");
      if (gutterLine) {
        const block = gutterLine.closest<HTMLElement>(".ml-codeblock");
        const line = Number(gutterLine.dataset.line);
        if (block && line) {
          const created = anchorForCodeLine(block, line);
          if (created) void this.createFromAnchor(created, `코드 ${line}줄에 코멘트`);
          else showToast("빈 줄에는 코멘트를 달 수 없습니다. 옆 줄이나 블록 전체에 달아 주세요.");
        }
        return;
      }
      const mark = target.closest<HTMLElement>("mark[data-comment-id]");
      if (mark) {
        if (isPhone()) this.openMarkLayer(mark);
        else flashHighlight(this.docEl, mark.dataset.commentId!); // tablet: single tap jumps
      }
    });
    this.docEl.addEventListener("dblclick", (e) => {
      const mark = (e.target as HTMLElement).closest<HTMLElement>("mark[data-comment-id]");
      if (mark && !isPhone()) this.openMarkLayer(mark);
    });
  }

  private openMarkLayer(mark: HTMLElement): void {
    const c = store.getComment(mark.dataset.commentId!);
    if (c) this.openCommentLayer(c, mark.getBoundingClientRect());
  }

  /** Comment layer for either mode; visual marks pass no rect and anchor to the pointer. */
  private openCommentLayer(c: Comment, rect?: DOMRect): void {
    const at =
      rect ??
      this.docEl
        .querySelector(`[data-comment-id="${CSS.escape(c.id)}"]`)
        ?.getBoundingClientRect() ??
      new DOMRect(window.innerWidth / 2 - 60, window.innerHeight / 2 - 60, 120, 24);
    openLayer(c, at, {
      onConfirm: () => this.confirmPosition(c),
      onEdit: () => void this.editComment(c),
      onToggleStatus: () => this.toggleStatus(c),
      onDelete: () => void this.deleteComment(c),
    });
  }

  // ── comment CRUD flows ──────────────────────────────────────────────────
  /**
   * `screenshot` (visual mode only) is captured in the background starting the
   * moment the selection/pin is made, so it usually resolves well before the
   * user finishes typing in the modal below — awaiting it here rarely adds
   * any perceptible delay.
   */
  private async createFromAnchor(
    created: AnchorDraft,
    heading: string,
    screenshot?: Promise<Blob | null>,
  ): Promise<void> {
    const isCode = isCodeAnchor(created.anchor);
    const body = await openCommentModal({ heading, quote: created.quote, isCode });
    if (body === null) return;
    const shot = await screenshot;
    store.addComment(created, body, shot);
    if (screenshot && !shot) showToast("코멘트는 저장했지만 화면 캡처는 만들지 못했습니다.");
  }

  /** "위치 맞음": make the spot an uncertain comment landed on its new anchor. */
  private confirmPosition(c: Comment): void {
    const anchor = this.visual ? this.visual.anchorHere(c.anchor) : this.textAnchorHere(c.anchor);
    if (anchor) store.confirmAnchor(c.id, anchor);
  }

  private textAnchorHere(anchor: Anchor): Anchor | null {
    if (!isQuoteAnchor(anchor)) return null;
    const blocks = textBlocks(this.docEl);
    const hit = new QuoteIndex(blocks).find(anchor);
    return hit && anchorAt(blocks[hit.unit].block, hit.start, hit.end, anchor.type).anchor;
  }

  private async editComment(c: Comment): Promise<void> {
    const isCode = isCodeAnchor(c.anchor);
    const body = await openCommentModal({ heading: `코멘트 편집 · ${c.ref}`, quote: c.quote, isCode, initial: c.body });
    if (body === null) return;
    store.updateBody(c.id, body);
  }

  private toggleStatus(c: Comment): void {
    store.setStatus(c.id, c.status === "resolved" ? "open" : "resolved");
  }

  /** Show each block's data-block-id on-screen so T-2 is verifiable without dev tools. */
  private toggleDebug(): void {
    this.debug = !this.debug;
    localStorage.setItem("ml.debug", this.debug ? "1" : "0");
    this.docEl.classList.toggle("ml-debug", this.debug);
  }

  private async deleteComment(c: Comment): Promise<void> {
    if (await confirmDialog(`코멘트 [${c.ref}]를 삭제할까요?`)) {
      store.deleteComment(c.id);
      const url = this.thumbUrls.get(c.id);
      if (url) {
        URL.revokeObjectURL(url);
        this.thumbUrls.delete(c.id);
      }
    }
  }

  /** Object URL for a comment's screenshot, created once and cached. */
  private thumbUrl(c: Comment): string | null {
    if (!c.screenshot) return null;
    let url = this.thumbUrls.get(c.id);
    if (!url) {
      url = URL.createObjectURL(c.screenshot);
      this.thumbUrls.set(c.id, url);
    }
    return url;
  }

  // ── source / import / export ────────────────────────────────────────────
  private async editSource(): Promise<void> {
    if (store.doc.contentType === "pdf") {
      await noticeDialog("PDF는 앱에서 직접 편집할 수 없습니다.\n수정한 PDF가 있다면 '원문 교체'로 바꿔 주세요. 코멘트는 유지됩니다.");
      return;
    }
    const isHtml = store.doc.contentType === "html";
    const next = await openTextModal({
      heading: `원문 편집 · ${CONTENT_LABEL[store.doc.contentType]} (코멘트는 유지·재앵커링)`,
      initial: store.doc.sourceText,
      mono: true,
      placeholder: isHtml ? "HTML을 입력/수정하세요…" : "마크다운을 입력/수정하세요…",
    });
    if (next === null || next === store.doc.sourceText) return;
    store.setSource(next, await fingerprint({ sourceText: next, assets: store.doc.assets }));
    await this.reportPositions("원문을 수정했습니다.");
  }

  /**
   * Swap the current document for a revised file, keeping its comments and
   * rounds. Opening a file always starts a separate document; this is the way to
   * carry a review over to the next draft.
   */
  private async replaceSourceFile(): Promise<void> {
    const doc = store.doc;
    const next = await this.pickRevision(doc.contentType);
    if (!next) return;
    const sourceHash = await fingerprint(next);
    // A review imported from JSON has no PDF yet, so the same file is news to it.
    const missingSource = doc.contentType === "pdf" && !doc.sourceBlob;
    if (sourceHash === doc.sourceHash && !missingSource) {
      showToast("고른 파일이 현재 원문과 같습니다. 바뀐 내용이 없습니다.");
      return;
    }
    store.replaceSource(next, sourceHash);
    await this.reportPositions("원문을 교체했습니다.");
  }

  private async pickRevision(current: ContentType): Promise<SourceContent | null> {
    const how =
      current === "html"
        ? await openChoice("개정본을 어떻게 고를까요?\n이미지·CSS가 딸린 문서는 폴더째 골라 주세요.", [
            { value: "file", label: "파일 하나" },
            { value: "folder", label: "폴더째" },
          ])
        : "file";
    if (!how) return null;

    if (how === "folder") {
      const folder = await pickFolder();
      if (folder) return { sourceText: folder.text, assets: folder.assets };
      await noticeDialog("폴더에서 .html 파일을 찾지 못했습니다.");
      return null;
    }
    const file = await pickFile(CONTENT_ACCEPT);
    if (!file) return null;
    const picked = contentTypeFromFilename(file.name);
    if (picked !== current) {
      await noticeDialog(
        `현재 문서는 ${CONTENT_LABEL[current]}인데 고른 파일은 ${CONTENT_LABEL[picked]}입니다.\n` +
          "원문 교체는 같은 형식끼리만 할 수 있습니다. 새 문서로 열려면 '파일 열기'를 사용하세요.",
      );
      return null;
    }
    return { sourceText: file.text, ...(picked === "pdf" && { sourceBlob: file.blob }) };
  }

  /** Say what became of the comments after the source changed. */
  private async reportPositions(what: string): Promise<void> {
    await this.visualReady;
    const comments = store.doc.comments;
    const failedToOpen = isVisualType(store.doc.contentType) && this.mountedKey === null;
    if (comments.length === 0 || failedToOpen) return;
    const { orphaned, uncertain } = countPositions(comments);
    const kept = comments.length - orphaned - uncertain;
    showToast(`${what} 코멘트 ${comments.length}개 — 유지 ${kept} · 확인 필요 ${uncertain} · 위치 못 찾음 ${orphaned}`);
  }

  private async openContentFile(): Promise<void> {
    const picked = await pickFile(CONTENT_ACCEPT);
    if (!picked) return;
    if (!(await this.confirmReplace())) return;
    const contentType = contentTypeFromFilename(picked.name);
    const doc = newDoc(titleFromFilename(picked.name), picked.text, contentType);
    // PDFs are binary: keep the bytes, not a string. IndexedDB stores Blobs natively.
    if (contentType === "pdf") doc.sourceBlob = picked.blob;
    doc.sourceHash = await fingerprint(doc);
    store.replaceDoc(doc);
  }

  /**
   * Open an HTML document together with its folder so relative images/CSS
   * resolve (srcdoc has no base URL — see HtmlSurface.inlineAssets).
   */
  private async openContentFolder(): Promise<void> {
    const picked = await pickFolder();
    if (!picked) {
      await noticeDialog("폴더에서 .html 파일을 찾지 못했습니다.");
      return;
    }
    if (!(await this.confirmReplace())) return;
    const doc = newDoc(titleFromFilename(picked.name), picked.text, "html");
    doc.assets = picked.assets;
    doc.sourceHash = await fingerprint(doc);
    store.replaceDoc(doc);
  }

  private async confirmReplace(): Promise<boolean> {
    if (store.doc.comments.length === 0) return true;
    return confirmDialog(
      "별도의 새 문서로 엽니다. 지금 문서와 코멘트는 '📁 문서' 목록에 남습니다.\n\n" +
        "지금 문서의 개정본이라면 취소하고 '원문 교체'를 사용하세요. 코멘트가 따라갑니다.",
    );
  }

  private async exportMd(): Promise<void> {
    await this.saveFile(`${safeName(store.doc.title)}.review.md`, await exportMarkdown(store.doc), "text/markdown", true);
  }

  private async exportJsonFile(): Promise<void> {
    await this.saveFile(`${safeName(store.doc.title)}.review.json`, await exportJson(store.doc), "application/json");
    if (jsonOmitsSource(store.doc)) {
      const what = store.doc.contentType === "pdf" ? "PDF 원본" : "폴더의 이미지·CSS 등 딸린 파일";
      await noticeDialog(
        `JSON에는 코멘트와 위치 정보만 들어 있고 ${what}은 들어 있지 않습니다.\n` +
          "백업하거나 다른 기기로 옮길 때는 원본 파일도 함께 보관하세요. 가져온 뒤 '원문 교체'로 다시 연결할 수 있습니다.",
      );
    }
  }

  private async saveFile(name: string, text: string, mime: string, bom = false): Promise<void> {
    try {
      await downloadText(name, text, mime, bom);
    } catch (err) {
      await noticeDialog(`내보내기 실패: ${(err as Error).message}`);
    }
  }

  private async importJsonFile(): Promise<void> {
    const picked = await pickFile(".json,application/json");
    if (!picked) return;
    let doc: ReviewDoc;
    try {
      doc = importJson(picked.text);
    } catch (err) {
      await noticeDialog(`불러오기 실패\n${(err as Error).message}`);
      return;
    }
    const existing =
      doc.id === store.doc.id ? store.doc : await store.loadStored(doc.id).catch(() => undefined);
    if (existing) {
      const ok = await confirmDialog(
        `같은 문서가 이미 저장되어 있습니다: "${existing.title}" (코멘트 ${existing.comments.length}개)\n\n` +
          `가져온 내용(코멘트 ${doc.comments.length}개)으로 덮어쓸까요? 기존 코멘트는 되돌릴 수 없습니다.`,
      );
      if (!ok) return;
      doc = keepLocalSource(doc, existing);
    }
    store.replaceDoc(doc);
  }

  private async reset(): Promise<void> {
    if (!(await confirmDialog("모든 데이터를 초기화할까요? (되돌릴 수 없음)"))) return;
    await store.reset();
  }

  // ── document switcher panel ─────────────────────────────────────────────
  private async openDocPanel(): Promise<void> {
    const { body, close } = openModalShell("📁 내 문서");

    const renderList = async (): Promise<void> => {
      clear(body);
      body.append(
        el("div", { class: "ml-docpanel-actions" }, [
          el("button", {
            class: "ml-btn ml-btn--primary ml-btn--sm",
            textContent: "＋ 새 문서",
            onclick: () => {
              store.createAndOpen();
              close();
            },
          }),
        ]),
      );

      const docs = (await store.allDocs()).sort((a, b) => b.updatedAt - a.updatedAt);
      if (docs.length === 0) {
        body.append(el("div", { class: "ml-empty" }, ["저장된 문서가 없습니다."]));
        return;
      }

      const list = el("div", { class: "ml-doclist" });
      for (const d of docs) {
        const active = d.id === store.doc.id;
        const open = () => {
          if (!active) void store.openDocById(d.id);
          close();
        };
        const main = el("div", { class: "ml-docitem-main", onclick: open }, [
          el("div", { class: "ml-docitem-title" }, [
            el("span", { class: "ml-type-badge" }, [CONTENT_LABEL[d.contentType] ?? "MD"]),
            d.title || "(제목 없음)",
          ]),
          el("div", { class: "ml-docitem-meta" }, [
            `코멘트 ${d.commentCount} · ${new Date(d.updatedAt).toLocaleString("ko-KR")}${active ? " · 현재" : ""}`,
          ]),
        ]);
        const actions = el("div", { class: "ml-docitem-actions" }, [
          el("button", { class: "ml-btn ml-btn--xs", textContent: "열기", onclick: open }),
          el("button", {
            class: "ml-btn ml-btn--xs",
            textContent: "이름",
            onclick: async () => {
              const name = await openPrompt({ heading: "문서 이름 변경", initial: d.title });
              if (name) {
                await store.renameDoc(d.id, name);
                await renderList();
              }
            },
          }),
          el("button", {
            class: "ml-btn ml-btn--xs ml-btn--danger",
            textContent: "삭제",
            onclick: async () => {
              if (await confirmDialog(`"${d.title}" 문서를 삭제할까요? (되돌릴 수 없음)`)) {
                await store.removeDoc(d.id);
                await renderList();
              }
            },
          }),
        ]);
        list.append(el("div", { class: `ml-docitem ${active ? "ml-docitem--active" : ""}` }, [main, actions]));
      }
      body.append(list);
    };

    await renderList();
  }
}

/** Identifies what the visual surface must show; any change means a remount. */
function surfaceKey(doc: ReviewDoc): string {
  return `${doc.id}|${doc.sourceHash}|${doc.allowScripts === true}`;
}

function countPositions(comments: Comment[]): { orphaned: number; uncertain: number } {
  return {
    orphaned: comments.filter((c) => c.orphaned).length,
    uncertain: comments.filter((c) => c.uncertain).length,
  };
}

function positionFlags(comments: Comment[]): string {
  return comments.map((c) => `${c.id}:${Number(c.orphaned)}${Number(c.uncertain ?? false)}`).join();
}

function saveFailureMessage(err: Error): string {
  const why = err.name === "QuotaExceededError" ? "저장 공간이 부족합니다" : err.message || err.name;
  return `⛔ 저장 실패 — 지금 변경 내용은 이 기기에 남지 않습니다. '⬇ json'으로 내보내 백업하세요. (${why})`;
}
