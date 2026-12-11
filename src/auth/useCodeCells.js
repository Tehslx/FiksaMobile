// The six boxes of the sign-in code, one real input per digit. Shared by the
// desktop sign-in card (SignInScreen.jsx) and the phone (mobile/src/Auth.jsx):
// the state and the keys live here, each screen draws the boxes its own way.
//
// Six real inputs, not six pictures over ONE hidden field: the first version did
// that and forced the caret to the end of it, which is why a digit could only
// ever be added or removed at the end. Editing the third digit is a normal thing
// to want, and it needs a real position: an input per box gives focus,
// tap-to-place and Tab for free, and leaves only the keys worth owning to the
// handlers below.
import { useEffect, useRef, useState } from "react";

const EMPTY = () => Array(6).fill("");

/**
 * @param active  the boxes are on screen (Ctrl+A belongs to them only then)
 * @param onEdit  the code was changed by hand: the caller clears its error
 */
export default function useCodeCells({ active = true, onEdit } = {}) {
  // Six slots, not a string. Clearing the third digit has to leave a HOLE where
  // it was; a string would close the gap and shift the rest left, so correcting
  // one digit would silently rewrite the ones after it.
  //
  // `code` is the string only where a string is what is meant. Joining collapses
  // the holes, which is exactly right for the two places it is used: a code with
  // a gap in it is shorter than six, so the length check still catches it, and
  // nothing is ever sent to the server unless all six are filled.
  const [digits, setDigits] = useState(EMPTY);
  const code = digits.join("");
  const cellRefs = useRef([]);
  const [focusAt, setFocusAt] = useState(-1);
  // True only while the code is complete AND nothing has been done to it since
  // the digit that completed it. That is the one state where a box holding the
  // caret is deliberately dark: the field has stopped asking for anything.
  const [settled, setSettled] = useState(false);
  // The selection ACROSS the boxes — {a, b} as anchor and head, or null for
  // none. The GROUP owns it, because six inputs cannot share one: each holds its
  // own native selection, so a drag from the second box to the fifth paints
  // nothing at all and Ctrl+A reaches only the one glyph under the caret. So the
  // range is state here and the boxes are drawn from it.
  //
  // Anchor and head rather than a sorted pair: Shift+Arrow has to grow AND
  // shrink from the end that is moving, which needs to know which end that is.
  const [sel, setSel] = useState(null);
  const selFrom = sel ? Math.min(sel.a, sel.b) : -1;
  const selTo   = sel ? Math.max(sel.a, sel.b) : -1;
  // The box the pointer went down on, for as long as the button stays down;
  // null when no drag is running. A ref, not state: nothing on screen is drawn
  // from it, and a re-render per pointer move would be wasted work.
  const dragFrom = useRef(null);
  // The row itself, so blur can ask whether focus is still somewhere inside it.
  const groupRef = useRef(null);

  // The lit box is the focused box, except while the code sits finished.
  //
  // While digits are still owed it is the one about to be filled. Once all six
  // are in, nothing is lit: the field has stopped asking, which is the whole
  // point of the boxes.
  //
  // An earlier version of this went dark the same way and it read as a bug,
  // because the light could not come back: it keyed off `onFocus` alone, and
  // clicking the box that ALREADY had focus fires no focus event, so the field
  // sat focused and dark with no way out. What clears `settled` now is the
  // interaction itself — mousedown (which fires whether or not the box is
  // already focused), any editing or navigation key, and a rejected code.
  //
  // -1 while nothing has focus, so an untouched form has no box lit either.
  //
  // A selection puts it out too. The lit border answers "where does the next
  // digit go"; a selection answers "what does the next digit replace", and they
  // are different questions about the same boxes. While a range is up it is the
  // only one being asked, and the filled boxes are the whole answer.
  const litCell = settled || sel ? -1 : focusAt;

  /**
   * The next slot still waiting for a digit, looking forward from `from` and
   * WRAPPING past the end; -1 when there is none left.
   *
   * The wrap is the point. Filling the fifth box when the third is still blank
   * used to hand focus to the sixth whether or not it already held a digit —
   * so the caret landed on finished work and the one hole in the code was
   * skipped. Going round to it is the only thing left to do.
   */
  function nextEmpty(list, from) {
    for (let n = 0; n < 6; n++) {
      const i = (from + n + 6) % 6;
      if (!list[i]) return i;
    }
    return -1;
  }

  /**
   * Put a digit in slot `i` and then go wherever there is still work.
   *
   * Nowhere left to go means the code is complete — including the case of
   * retyping one digit of six that were already all there, which finishes the
   * code again and should look finished again.
   *
   * A selection is replaced by what is typed, exactly as selected text is: the
   * boxes it covers empty and the digit lands at its START, whichever box the
   * caret happened to be in. Select all, type a digit, and you are back at a
   * fresh code with one digit in it.
   */
  function commitDigit(i, value) {
    const next = digits.slice();
    let at = i;
    if (sel) {
      for (let n = selFrom; n <= selTo; n++) next[n] = "";
      at = selFrom;
      setSel(null);
    }
    next[at] = value;
    setDigits(next);
    onEdit?.();
    const target = nextEmpty(next, at + 1);
    setSettled(target === -1);
    if (target !== -1) focusCell(target);
  }

  /**
   * Several digits at once. A pasted code, or a whole one from the keyboard's
   * suggestion or autofill, is the WHOLE code, so it fills from the first box
   * rather than from whichever one happened to have the caret. A few digits the
   * keyboard sent in one go (`from`) go on from the box they were typed into.
   */
  function fillCode(text, from = 0) {
    const next = from ? digits.slice() : EMPTY();
    for (let n = 0; n < text.length && from + n < 6; n++) next[from + n] = text[n];
    setDigits(next);
    // Whatever was highlighted has just been overwritten, so the range has
    // nothing left to point at.
    setSel(null);
    onEdit?.();
    const target = nextEmpty(next, from + text.length);
    setSettled(target === -1);
    if (target !== -1) focusCell(target);
  }

  /** Empty every box the selection covers, and leave the caret at its start. */
  function clearSelected() {
    const next = digits.slice();
    for (let n = selFrom; n <= selTo; n++) next[n] = "";
    setDigits(next);
    setSel(null);
    setSettled(false);
    onEdit?.();
    focusCell(selFrom);
  }

  function focusCell(i) {
    const el = cellRefs.current[i];
    // Out of range is a no-op on purpose: past the last box the focus simply
    // stays put, which is what makes the sixth digit end the sequence.
    if (!el) return;
    el.focus();
    // The box's OWN selection, collapsed at the end and never a range. One
    // glyph has nothing worth selecting on its own, and a digit painted on
    // every arrow press reads as text being edited rather than a slot being
    // pointed at. Selecting several boxes is a different thing entirely and
    // lives in `sel`, above.
    el.setSelectionRange(el.value.length, el.value.length);
  }

  function setDigit(i, value) {
    setDigits((prev) => { const next = prev.slice(); next[i] = value; return next; });
    onEdit?.();
  }

  /**
   * Anything the key handler did not take first: an IME, and above all a phone
   * keyboard, which reports most keys as "Unidentified" and leaves the edit to
   * arrive here as text.
   *
   * What was TYPED is the event's own `data`, not the box's value: a box that
   * already held a digit now holds two, in whichever order the caret put them.
   * Six digits at once are a whole code (the keyboard's suggestion, autofill);
   * fewer go on from this box. An emptied box is a deletion the key handler never saw.
   */
  function onCellChange(e, i) {
    const typed = e.nativeEvent?.data;
    const got = (typed ?? e.target.value).replace(/\D/g, "");
    if (got.length > 1) fillCode(got, got.length >= 6 ? 0 : i);
    else if (got) commitDigit(i, got);
    else if (!e.target.value) { setSettled(false); setDigit(i, ""); }
  }

  function onCellKeyDown(e, i) {
    const k = e.key;

    // Every chord belongs to somebody else: Ctrl+A to the screen-wide handler
    // further down, Ctrl+V to the browser's paste, Ctrl+C and Ctrl+X to the
    // clipboard events on the row (which is also where the context menu
    // arrives). Checked before the plain keys so that Ctrl+Home is not read as
    // Home.
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (/^\d$/.test(k)) {
      // Taken here rather than left to the input, so typing over a digit
      // REPLACES it, selected or not.
      e.preventDefault();
      commitDigit(i, k);
      return;
    }

    if (k === "Backspace" || k === "Delete") {
      e.preventDefault();
      setSettled(false);
      // A selection goes as one, and that is the whole of it: both keys clear
      // exactly what is highlighted and neither reaches past it.
      if (sel) { clearSelected(); return; }
      // Delete empties the box under the caret and stays there. Backspace does
      // the same when there is something to empty, so a mistake can be retyped
      // in place, and otherwise reaches back a box — which is how every code
      // field on the web behaves.
      if (k === "Delete" || digits[i]) setDigit(i, "");
      else if (i > 0) { setDigit(i - 1, ""); focusCell(i - 1); }
      return;
    }

    // Shift builds a range from the keyboard, growing and shrinking from the
    // head — the end that moves — so a selection can be taken back one box at a
    // time. The anchor stays where it started and keeps the focus, which is why
    // nothing here calls focusCell: the head is drawn, not focused.
    if (e.shiftKey && (k === "ArrowLeft" || k === "ArrowRight" || k === "Home" || k === "End")) {
      e.preventDefault();
      setSettled(false);
      const anchor = sel ? sel.a : i;
      const head = sel ? sel.b : i;
      const to = k === "ArrowLeft"  ? Math.max(0, head - 1)
               : k === "ArrowRight" ? Math.min(5, head + 1)
               : k === "Home"       ? 0
               :                      5;
      // Back onto the anchor is no selection at all rather than a one-box one:
      // a single highlighted box is what a caret already says.
      setSel(to === anchor ? null : { a: anchor, b: to });
      return;
    }

    // Arrows without Shift collapse the range the way they collapse selected
    // text — to the end they point at — instead of stepping one box from
    // wherever the focus happened to be left.
    if (k === "ArrowLeft")  { e.preventDefault(); setSettled(false); focusCell(sel ? selFrom : i - 1); setSel(null); return; }
    if (k === "ArrowRight") { e.preventDefault(); setSettled(false); focusCell(sel ? selTo   : i + 1); setSel(null); return; }
    if (k === "Home")       { e.preventDefault(); setSettled(false); setSel(null); focusCell(0); return; }
    if (k === "End")        { e.preventDefault(); setSettled(false); setSel(null); focusCell(5); return; }
    // Escape drops the selection and nothing else — and only when there is one
    // to drop, so the key stays free for whatever else wants it.
    if (k === "Escape" && sel) { e.preventDefault(); setSel(null); return; }

    // Everything else falls through untouched: Tab, Enter to submit.
  }

  /**
   * A press starts a drag: the box it lands on becomes the anchor, and the old
   * selection goes — a click is a click, not the start of a highlight.
   *
   * mousedown, not click or focus: it is the only one of the three that fires
   * when the box you press is the one that already has focus, which is
   * precisely the case that used to strand the field looking dark while it was
   * perfectly live.
   *
   * The right button only opens the menu (ui/editMenu.js), and on a selected
   * box it must leave the selection alone, or Copy would have nothing left to
   * copy. On a box outside it, it moves the caret there and the selection goes,
   * as a right-click outside selected text does anywhere.
   */
  function onCellMouseDown(e, i) {
    if (e.button !== 0) {
      if (sel && (i < selFrom || i > selTo)) setSel(null);
      return;
    }
    setSettled(false);
    setSel(null);
    dragFrom.current = i;
  }

  /** Crossing a box with the button still down stretches the range onto it. */
  function onCellMouseEnter(e, i) {
    if (dragFrom.current === null || !(e.buttons & 1)) return;
    // Back on the box it started from is one box, which is a caret, not a
    // selection — same rule the keyboard follows.
    setSel(dragFrom.current === i ? null : { a: dragFrom.current, b: i });
  }

  /**
   * A double click takes the lot. It is the same gesture that takes the word
   * under it in any field, and the code is the only word these boxes hold —
   * six of them for one thing that gets pasted, retyped or thrown away whole.
   */
  function selectAll() {
    setSettled(false);
    setSel({ a: 0, b: 5 });
  }

  // The button can come up anywhere — over another box, off the card, outside
  // the window — so the drag ends on the document rather than on any box.
  useEffect(() => {
    const end = () => { dragFrom.current = null; };
    window.addEventListener("mouseup", end);
    return () => window.removeEventListener("mouseup", end);
  }, []);

  /**
   * Select all, from anywhere on the screen while the boxes are on it.
   *
   * On the window rather than on the boxes, because the boxes only hear the
   * chord while one of them has the focus — and after a click on the card, on
   * the timer, on Resend, none of them does.
   *
   * `e.code` — the PHYSICAL key — and not `e.key`. With a Russian layout on,
   * that key reports as "ф", which is why matching the letter worked only for
   * people typing in Latin. `e.key` stays as a second chance for the layouts
   * that move A somewhere else entirely (AZERTY, Dvorak).
   *
   * Capture, so the decision is made before the focused box's own handler and
   * before the browser gets to select the one glyph inside it.
   */
  useEffect(() => {
    if (!active) return;
    function onKey(e) {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (!(e.code === "KeyA" || e.key === "a" || e.key === "A")) return;
      // Another text field (the language search) selects its own text.
      if (e.target instanceof HTMLInputElement && !groupRef.current?.contains(e.target)) return;
      e.preventDefault();
      selectAll();
      // The chord has to leave the keyboard somewhere useful: whatever is typed
      // next replaces the selection, and only a box can hear it.
      focusCell(0);
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [active]);   // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Copy what is highlighted, since the boxes cannot: each input holds its own
   * empty selection, so the clipboard would otherwise take nothing at all.
   *
   * Only when there IS a range — no selection means the keystroke is not about
   * these boxes, and quietly filling the clipboard with the whole code would be
   * a surprise.
   */
  function onCopy(e) {
    if (!sel) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", digits.slice(selFrom, selTo + 1).join(""));
  }

  function onCut(e) {
    if (!sel) return;
    onCopy(e);
    clearSelected();
  }

  function onPaste(e) {
    const pasted = (e.clipboardData?.getData("text") ?? "").replace(/\D/g, "").slice(0, 6);
    if (!pasted) return;
    e.preventDefault();
    fillCode(pasted);
  }

  return {
    digits, code, sel, selFrom, selTo, litCell, groupRef,
    focusCell, setDigit, clearSelected, selectAll,
    /** A fresh code: every box empty, nothing selected. */
    reset() { setDigits(EMPTY()); setSel(null); setSettled(false); },
    /** A rejected code lights its box again. */
    unsettle: () => setSettled(false),
    // On the row, not on the boxes: the events are raised at whichever box holds
    // the focus and bubble to here, and the selection they are about belongs to
    // the row anyway.
    groupProps: { ref: groupRef, onPaste, onCopy, onCut },
    cellProps: (i) => ({
      ref: (el) => { cellRefs.current[i] = el; },
      value: digits[i],
      inputMode: "numeric",
      onChange: (e) => onCellChange(e, i),
      onKeyDown: (e) => onCellKeyDown(e, i),
      onMouseDown: (e) => onCellMouseDown(e, i),
      onMouseEnter: (e) => onCellMouseEnter(e, i),
      onDoubleClick: (e) => { e.preventDefault(); selectAll(); },
      onFocus: () => setFocusAt(i),
      onBlur: (e) => {
        setFocusAt((was) => (was === i ? -1 : was));
        // The selection belongs to the row, so it survives focus moving from one
        // box to another and dies only when focus leaves the row altogether —
        // including for nothing at all, where relatedTarget is null.
        if (!groupRef.current?.contains(e.relatedTarget)) setSel(null);
      },
    }),
  };
}
