// The address check of the sign-in form, shared by the desktop screen
// (SignInScreen.jsx) and the phone (mobile/src/Auth.jsx).

/**
 * What is wrong with this address — an i18n key, or null if nothing is.
 *
 * Deliberately NOT an RFC 5322 regex. That grammar admits quoted strings,
 * comments and folding whitespace, so the "complete" pattern is famously a few
 * thousand characters long, and having matched or not matched it still cannot
 * tell anybody what to fix. This checks what people actually get wrong, and
 * everything it rejects is genuinely undeliverable rather than merely unusual.
 *
 * Two answers, not seven. "Your domain label starts with a hyphen" is a fact
 * about a string, not help to a person; whoever typed it can see their own
 * address, and "check it again" is the whole of the advice either way.
 */
export function emailProblem(raw) {
  const value = String(raw ?? "").trim();
  if (!value) return "errEmailRequired";
  // SMTP's ceiling for a whole address, and a hard stop before anything below
  // has to walk a pasted novel.
  if (value.length > 254) return "errEmailFormat";
  // Any whitespace inside is almost always a pasted "Name <a@b.c>" or a stray
  // space from a mail client.
  if (/\s/.test(value)) return "errEmailFormat";

  // Exactly one @, and not in first position. Zero is the everyday typo; two is
  // a paste that took a line too many.
  const at = value.indexOf("@");
  if (at < 1 || value.lastIndexOf("@") !== at) return "errEmailFormat";
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);

  if (local.length > 64) return "errEmailFormat";
  // The unquoted local part, per RFC 5322's "dot-atom".
  if (!/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+$/.test(local)) return "errEmailFormat";
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return "errEmailFormat";

  if (domain.length > 253) return "errEmailFormat";
  const labels = domain.split(".");
  // A bare host with no dot cannot be reached from outside its own network, so
  // for a sign-in form it is a mistake every time.
  if (labels.length < 2) return "errEmailFormat";
  if (labels.some((l) => !/^[A-Za-z0-9-]{1,63}$/.test(l) || l.startsWith("-") || l.endsWith("-"))) {
    return "errEmailFormat";
  }
  // A real suffix is letters and at least two of them: ".c" is a typo for ".com"
  // and ".123" is somebody's idea of an IP address.
  if (!/^[A-Za-z]{2,}$/.test(labels[labels.length - 1])) return "errEmailFormat";

  return null;
}
