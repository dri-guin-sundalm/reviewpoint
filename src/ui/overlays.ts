import type { Comment } from "../types.ts";
import { el, isPhone } from "./dom.ts";

function backdrop(onClose: () => void): HTMLElement {
  const bd = el("div", { class: "ml-backdrop" });
  bd.addEventListener("click", (e) => {
    if (e.target === bd) onClose();
  });
  return bd;
}

export interface CommentModalOpts {
  heading: string;
  quote: string;
  isCode: boolean;
  initial?: string;
}

/** Create/edit a comment. Resolves to the body text, or null if cancelled. */
export function openCommentModal(opts: CommentModalOpts): Promise<string | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (val: string | null) => {
      if (done) return;
      done = true;
      bd.remove();
      document.removeEventListener("keydown", onKey);
      resolve(val);
    };

    const textarea = el("textarea", {
      class: "ml-textarea",
      value: opts.initial ?? "",
      placeholder: "코멘트를 입력하세요…",
      rows: 4,
    });

    const preview = el(
      "div",
      { class: opts.isCode ? "ml-quote ml-quote--code" : "ml-quote" },
      [opts.quote || "(빈 선택)"],
    );

    const modal = el("div", { class: "ml-modal" }, [
      el("div", { class: "ml-modal-head" }, [opts.heading]),
      el("div", { class: "ml-modal-label" }, ["대상"]),
      preview,
      el("div", { class: "ml-modal-label" }, ["코멘트"]),
      textarea,
      el("div", { class: "ml-modal-actions" }, [
        el("button", { class: "ml-btn ml-btn--ghost", textContent: "취소", onclick: () => finish(null) }),
        el("button", {
          class: "ml-btn ml-btn--primary",
          textContent: "저장",
          onclick: () => finish(textarea.value.trim()),
        }),
      ]),
    ]);

    const bd = backdrop(() => finish(null));
    bd.append(modal);
    document.body.append(bd);
    textarea.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") finish(null);
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) finish(textarea.value.trim());
    };
    document.addEventListener("keydown", onKey);
  });
}

export interface TextModalOpts {
  heading: string;
  initial?: string;
  placeholder?: string;
  saveLabel?: string;
  mono?: boolean;
}

/** Generic multi-line text editor modal (e.g. edit the source markdown, T-11). */
export function openTextModal(opts: TextModalOpts): Promise<string | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (val: string | null) => {
      if (done) return;
      done = true;
      bd.remove();
      document.removeEventListener("keydown", onKey);
      resolve(val);
    };
    const textarea = el("textarea", {
      class: opts.mono ? "ml-textarea ml-textarea--mono ml-textarea--tall" : "ml-textarea ml-textarea--tall",
      value: opts.initial ?? "",
      placeholder: opts.placeholder ?? "",
      rows: 14,
    });
    const modal = el("div", { class: "ml-modal ml-modal--wide" }, [
      el("div", { class: "ml-modal-head" }, [opts.heading]),
      textarea,
      el("div", { class: "ml-modal-actions" }, [
        el("button", { class: "ml-btn ml-btn--ghost", textContent: "취소", onclick: () => finish(null) }),
        el("button", {
          class: "ml-btn ml-btn--primary",
          textContent: opts.saveLabel ?? "저장",
          onclick: () => finish(textarea.value),
        }),
      ]),
    ]);
    const bd = backdrop(() => finish(null));
    bd.append(modal);
    document.body.append(bd);
    textarea.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") finish(null);
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) finish(textarea.value);
    };
    document.addEventListener("keydown", onKey);
  });
}

export interface PromptOpts {
  heading: string;
  initial?: string;
  placeholder?: string;
  saveLabel?: string;
}

/** Single-line text prompt (e.g. rename a document). Resolves to text or null. */
export function openPrompt(opts: PromptOpts): Promise<string | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (val: string | null) => {
      if (done) return;
      done = true;
      bd.remove();
      document.removeEventListener("keydown", onKey);
      resolve(val);
    };
    const input = el("input", { class: "ml-input", value: opts.initial ?? "", placeholder: opts.placeholder ?? "", type: "text" });
    const modal = el("div", { class: "ml-modal ml-modal--narrow" }, [
      el("div", { class: "ml-modal-head" }, [opts.heading]),
      input,
      el("div", { class: "ml-modal-actions" }, [
        el("button", { class: "ml-btn ml-btn--ghost", textContent: "취소", onclick: () => finish(null) }),
        el("button", { class: "ml-btn ml-btn--primary", textContent: opts.saveLabel ?? "확인", onclick: () => finish(input.value.trim()) }),
      ]),
    ]);
    const bd = backdrop(() => finish(null));
    bd.append(modal);
    document.body.append(bd);
    input.focus();
    input.select();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") finish(null);
      if (e.key === "Enter") finish(input.value.trim());
    };
    document.addEventListener("keydown", onKey);
  });
}

/** A reusable modal shell whose body the caller fills (e.g. the document panel). */
export function openModalShell(heading: string, opts?: { wide?: boolean }): { body: HTMLElement; close: () => void } {
  const body = el("div");
  const modal = el("div", { class: `ml-modal${opts?.wide ? " ml-modal--wide" : ""}` }, [
    el("div", { class: "ml-modal-head" }, [heading]),
    body,
  ]);
  const close = () => bd.remove();
  const bd = backdrop(() => close());
  bd.append(modal);
  document.body.append(bd);
  return { body, close };
}

export function confirmDialog(message: string): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (val: boolean) => {
      bd.remove();
      resolve(val);
    };
    const modal = el("div", { class: "ml-modal ml-modal--narrow" }, [
      el("div", { class: "ml-modal-msg" }, [message]),
      el("div", { class: "ml-modal-actions" }, [
        el("button", { class: "ml-btn ml-btn--ghost", textContent: "취소", onclick: () => finish(false) }),
        el("button", { class: "ml-btn ml-btn--danger", textContent: "확인", onclick: () => finish(true) }),
      ]),
    ]);
    const bd = backdrop(() => finish(false));
    bd.append(modal);
    document.body.append(bd);
  });
}

/** A message that needs no decision — just an acknowledgement. */
export function noticeDialog(message: string): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      bd.remove();
      resolve();
    };
    const ok = el("button", { class: "ml-btn ml-btn--primary", textContent: "확인", onclick: finish });
    const bd = backdrop(finish);
    bd.append(
      el("div", { class: "ml-modal ml-modal--narrow" }, [
        el("div", { class: "ml-modal-msg" }, [message]),
        el("div", { class: "ml-modal-actions" }, [ok]),
      ]),
    );
    document.body.append(bd);
    ok.focus();
  });
}

/** Pick one of several named options; null when dismissed. */
export function openChoice<T extends string>(
  heading: string,
  options: { value: T; label: string }[],
): Promise<T | null> {
  return new Promise((resolve) => {
    const finish = (val: T | null) => {
      bd.remove();
      resolve(val);
    };
    const bd = backdrop(() => finish(null));
    bd.append(
      el("div", { class: "ml-modal ml-modal--narrow" }, [
        el("div", { class: "ml-modal-msg" }, [heading]),
        el("div", { class: "ml-modal-actions" }, [
          el("button", { class: "ml-btn ml-btn--ghost", textContent: "취소", onclick: () => finish(null) }),
          ...options.map(({ value, label }) =>
            el("button", { class: "ml-btn ml-btn--primary", textContent: label, onclick: () => finish(value) }),
          ),
        ]),
      ]),
    );
    document.body.append(bd);
  });
}

/** Transient status line; a new one replaces the previous. */
export function showToast(message: string): void {
  document.querySelector(".ml-toast")?.remove();
  const toast = el("div", { class: "ml-toast", role: "status" }, [message]);
  document.body.append(toast);
  setTimeout(() => toast.remove(), 6000);
}

export interface LayerHandlers {
  /** Accept the position of an uncertain comment. */
  onConfirm: () => void;
  onEdit: () => void;
  onToggleStatus: () => void;
  onDelete: () => void;
}

/** Status badges, position trouble first. */
export function commentBadges(c: Comment): HTMLElement[] {
  if (c.orphaned) return [el("span", { class: "ml-badge ml-badge--orphan" }, ["🔴 위치 못 찾음"])];
  const status = el("span", { class: `ml-badge ml-badge--${c.status}` }, [
    c.status === "resolved" ? "해결" : "열림",
  ]);
  if (!c.uncertain) return [status];
  return [el("span", { class: "ml-badge ml-badge--uncertain" }, ["🟠 위치 확인 필요"]), status];
}

/** Full-size viewer for a comment's captured screenshot. */
export function openImageLightbox(url: string): void {
  const close = () => bd.remove();
  const img = el("img", { class: "ml-lightbox-img", src: url });
  const bd = backdrop(close);
  bd.classList.add("ml-lightbox");
  bd.append(img);
  document.body.append(bd);
}

/**
 * Comment layer over a highlight: popover near `rect` on tablet/desktop, a
 * bottom sheet on phone (T-12). Always within the viewport — never clipped.
 */
export function openLayer(comment: Comment, rect: DOMRect, h: LayerHandlers): void {
  document.querySelector(".ml-layer-wrap")?.remove();

  // Scoped to this layer's lifetime — created fresh on open, revoked on close,
  // unlike the sidebar list (which re-renders often and caches its own URLs).
  let thumbUrl: string | null = null;
  const close = () => {
    if (thumbUrl) URL.revokeObjectURL(thumbUrl);
    wrap.remove();
  };
  const statusText = comment.status === "resolved" ? "다시 열기" : "해결로 표시";

  const body = el("div", { class: "ml-layer-body" }, [comment.body || "(내용 없음)"]);
  const meta = el("div", { class: "ml-layer-meta" }, [
    ...commentBadges(comment),
    el("span", { class: "ml-layer-ref", textContent: comment.ref }),
  ]);
  const actions = el("div", { class: "ml-layer-actions" }, [
    ...(comment.uncertain
      ? [el("button", { class: "ml-btn ml-btn--sm ml-btn--primary", textContent: "위치 맞음", onclick: () => { close(); h.onConfirm(); } })]
      : []),
    el("button", { class: "ml-btn ml-btn--sm", textContent: "편집", onclick: () => { close(); h.onEdit(); } }),
    el("button", { class: "ml-btn ml-btn--sm", textContent: statusText, onclick: () => { close(); h.onToggleStatus(); } }),
    el("button", { class: "ml-btn ml-btn--sm ml-btn--danger", textContent: "삭제", onclick: () => { close(); h.onDelete(); } }),
  ]);

  const phone = isPhone();
  const layerChildren = [meta];
  if (comment.screenshot) {
    thumbUrl = URL.createObjectURL(comment.screenshot);
    const url = thumbUrl;
    layerChildren.push(
      el("img", {
        class: "ml-layer-thumb",
        src: url,
        onclick: (e: Event) => { e.stopPropagation(); openImageLightbox(url); },
      }),
    );
  }
  layerChildren.push(body, actions);

  const layer = el("div", { class: phone ? "ml-layer ml-layer--sheet" : "ml-layer ml-layer--popover" }, layerChildren);
  if (phone) {
    layer.prepend(el("div", { class: "ml-sheet-grip" }));
  }

  const wrap = el("div", { class: "ml-layer-wrap" });
  wrap.addEventListener("click", (e) => {
    if (e.target === wrap) close();
  });
  wrap.append(layer);
  document.body.append(wrap);

  if (!phone) {
    // Clamp the popover inside the viewport.
    const pad = 8;
    const lr = layer.getBoundingClientRect();
    let top = rect.bottom + 6;
    if (top + lr.height > window.innerHeight - pad) top = Math.max(pad, rect.top - lr.height - 6);
    let left = rect.left;
    if (left + lr.width > window.innerWidth - pad) left = window.innerWidth - lr.width - pad;
    left = Math.max(pad, left);
    layer.style.top = `${top}px`;
    layer.style.left = `${left}px`;
  }
}
