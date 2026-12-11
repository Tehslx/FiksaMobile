// One line under one field, about that field.
//
// Replaces what `type="email"` and its friends used to do on their own. The
// browser's bubble is drawn by the OS: it lands outside the window, in the
// system language, in a grey that belongs to no theme, and it covers the button
// you were reaching for. This says the same thing in the form's own voice, in
// the place the eye is already going — directly below the box that is wrong.
//
// Shared rather than copied, because every field that can complain complains in
// this shape: the address and the six-digit code on the sign-in card, the name
// on the screen after it. Two spellings of the same message read as two
// different forms, and there is only one form here.
//
// A sibling of the field, never a child of its <label>: a <p> is flow content
// and a label may only hold phrasing. The tie is `aria-describedby` on the
// input pointing at `id`, which is what a screen reader follows anyway.
export default function FieldError({ id, text }) {
  return (
    <p className="sh-field-error" id={id} role="alert">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
        <circle cx="12" cy="12" r="9.5" strokeWidth="1.7" />
        <path d="M12 7.5v5.5" />
        <path d="M12 16.4v.1" />
      </svg>
      <span>{text}</span>
    </p>
  );
}
