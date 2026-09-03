import type { Comment } from "../types.ts";
import { isVisualType } from "../types.ts";
import { store, newDoc, SEED_SOURCE } from "../store/store.ts";
import { clearAll } from "../store/db.ts";
import {
  rendererFor,
  CONTENT_LABEL,
  CONTENT_ACCEPT,
  contentTypeFromFilename,
  titleFromFilename,
} from "../content/registry.ts";
import { applyHighlights, flashHighlight } from "../highlight/apply.ts";
import {
  anchorFromSelection,
  anchorForBlock,
  anchorForCodeLine,
  blockOf,
  type AnchorDraft,
} from "../anchor/create.ts";
import { VisualController } from "../visual/controller.ts";
import { anchorLabel, isCodeAnchor } from "../anchor/label.ts";
import { exportMarkdown } from "../export/markdown.ts";
import { exportJson, importJson } from "../export/json.ts";
import { downloadText, pickFile, pickFolder } from "../util/file.ts";
import { el, clear, isPhone, truncate, safeName } from "./dom.ts";
import { openCommentModal, openTextModal, confirmDialog, openLayer, openModalShell, openPrompt, openImageLightbox } from "./overlays.ts";



export class App {
  private root: HTMLElement;
  private docEl!: HTMLElement;
  private listEl!: HTMLElement;
  private roundsEl!: HTMLElement;
  private warnEl!: HTMLElement;
  private countEl!: HTMLElement;
  private typeBadge!: HTMLElement;
  private toolbar!: HTMLElement;
  private lastRange: Range | null = null;
  private debug = localStorage.getItem("ml.debug") === "1";
  /** Visual-mode driver; null while a text document is open. */
  private visual: VisualController | null = null;
  private mountedDocId: string | null = null;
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
  }

  // ── shell ──────────────────────────────────────────────────────────────
  private buildShell(): void {
    this.docEl = el("article", { id: "ml-doc", class: "ml-doc" });
    this.listEl = el("div", { id: "ml-comment-list", class: "ml-list" });
    this.roundsEl = el("div", { class: "ml-rounds" });
    this.warnEl = el("div", { class: "ml-warning", hidden: true });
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
    this.root.append(topbar, main, this.toolbar);
  }

  private actionBtn(label: string, onClick: () => void, extra = ""): HTMLElement {
    return el("button", { class: `ml-btn ml-btn--sm ${extra}`, textContent: label, onclick: onClick });
  }

  async start(): Promise<void> {
    await store.init();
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
    this.renderSidebar();
    this.updateModeUi();

    if (isVisualType(type)) {
      void this.renderVisual();
      return;
    }

    this.teardownVisual();
    rendererFor(type)(this.docEl, store.doc.sourceText);
    const { orphaned } = applyHighlights(this.docEl, store.doc.comments);
    this.docEl.classList.toggle("ml-debug", this.debug);
    this.injectBlockHandles();
    this.showOrphanWarning(orphaned.length);
  }

  private showOrphanWarning(count: number): void {
    if (count > 0) {
      this.warnEl.hidden = false;
      this.warnEl.textContent = `⚠️ 원문 변경으로 ${count}개 코멘트가 위치를 잃었습니다 · sourceHash: ${store.doc.sourceHash}`;
    } else {
      this.warnEl.hidden = true;
    }
  }

  // ── visual mode ─────────────────────────────────────────────────────────
  /**
   * Mount the visual surface once per document, then only push comment updates —
   * remounting on every store change would reload the iframe / re-render every
   * PDF page and lose scroll position.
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
        onOrphanChange: (orphaned) => this.showOrphanWarning(orphaned.length),
      });
    }

    if (this.mountedDocId !== doc.id) {
      this.mountedDocId = doc.id;
      try {
        await this.visual.mount(doc, doc.comments);
      } catch (err) {
        this.mountedDocId = null;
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
    this.mountedDocId = null;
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
    store.setAllowScripts(turningOn);
    // The sandbox attribute only takes effect on load → remount the surface.
    this.remountVisual();
  }

  /** Force the visual surface to rebuild on the next render. */
  private remountVisual(): void {
    this.mountedDocId = null;
    void this.renderVisual();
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
    const badge = c.orphaned
      ? el("span", { class: "ml-badge ml-badge--orphan" }, ["🔴 위치 못 찾음"])
      : el("span", { class: `ml-badge ml-badge--${c.status}` }, [c.status === "resolved" ? "해결" : "열림"]);

    const head = el("div", { class: "ml-card-head" }, [
      el("span", { class: "ml-card-ref", dataset: { round: c.round } }, [c.ref]),
      el("span", { class: "ml-card-type" }, [anchorLabel(c.anchor)]),
      badge,
    ]);
    const quote = el(
      "div",
      { class: isCodeAnchor(c.anchor) ? "ml-card-quote ml-card-quote--code" : "ml-card-quote" },
      [truncate(c.quote, 80)],
    );
    const thumb = this.thumbUrl(c);
    const body = el("div", { class: "ml-card-body" }, [c.body || "(내용 없음)"]);
    const actions = el("div", { class: "ml-card-actions" }, [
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
      { class: `ml-card ${c.status === "resolved" ? "ml-card--resolved" : ""} ${c.orphaned ? "ml-card--orphan" : ""}`, dataset: { commentId: c.id } },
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
    store.addComment(created, body, await screenshot);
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
    const isHtml = store.doc.contentType === "html";
    const next = await openTextModal({
      heading: `원문 편집 · ${CONTENT_LABEL[store.doc.contentType]} (코멘트는 유지·재앵커링)`,
      initial: store.doc.sourceText,
      mono: true,
      placeholder: isHtml ? "HTML을 입력/수정하세요…" : "마크다운을 입력/수정하세요…",
    });
    if (next === null) return;
    store.setSource(next);
  }

  private async openContentFile(): Promise<void> {
    const picked = await pickFile(CONTENT_ACCEPT);
    if (!picked) return;
    if (!(await this.confirmReplace())) return;
    const contentType = contentTypeFromFilename(picked.name);
    const doc = newDoc(titleFromFilename(picked.name), picked.text, contentType);
    // PDFs are binary: keep the bytes, not a string. IndexedDB stores Blobs natively.
    if (contentType === "pdf") doc.sourceBlob = picked.blob;
    store.replaceDoc(doc);
  }

  /**
   * Open an HTML document together with its folder so relative images/CSS
   * resolve (srcdoc has no base URL — see HtmlSurface.inlineAssets).
   */
  private async openContentFolder(): Promise<void> {
    const picked = await pickFolder();
    if (!picked) {
      await confirmDialog("폴더에서 .html 파일을 찾지 못했습니다.");
      return;
    }
    if (!(await this.confirmReplace())) return;
    const doc = newDoc(titleFromFilename(picked.name), picked.text, "html");
    doc.assets = picked.assets;
    store.replaceDoc(doc);
  }

  private async confirmReplace(): Promise<boolean> {
    if (store.doc.comments.length === 0) return true;
    return confirmDialog("현재 코멘트를 비우고 새 문서를 열까요?");
  }

  private async exportMd(): Promise<void> {
    await this.saveFile(`${safeName(store.doc.title)}.review.md`, await exportMarkdown(store.doc), "text/markdown", true);
  }

  private async exportJsonFile(): Promise<void> {
    await this.saveFile(`${safeName(store.doc.title)}.review.json`, await exportJson(store.doc), "application/json");
  }

  private async saveFile(name: string, text: string, mime: string, bom = false): Promise<void> {
    try {
      await downloadText(name, text, mime, bom);
    } catch (err) {
      await confirmDialog(`내보내기 실패: ${(err as Error).message}`);
    }
  }

  private async importJsonFile(): Promise<void> {
    const picked = await pickFile(".json,application/json");
    if (!picked) return;
    try {
      store.replaceDoc(importJson(picked.text));
    } catch (err) {
      await confirmDialog(`불러오기 실패: ${(err as Error).message}`);
    }
  }

  private async reset(): Promise<void> {
    if (!(await confirmDialog("모든 데이터를 초기화할까요? (되돌릴 수 없음)"))) return;
    await clearAll();
    store.replaceDoc(newDoc("새 문서", SEED_SOURCE));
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
            `코멘트 ${d.comments.length} · ${new Date(d.updatedAt).toLocaleString("ko-KR")}${active ? " · 현재" : ""}`,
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
