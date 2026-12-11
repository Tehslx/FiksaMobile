// Google's mark, for the sign-in buttons (desktop and phone), drawn rather than
// linked: the app runs from file:// and is expected to work offline, so a
// remote asset would just be a broken image.
export default function GoogleIcon({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden>
      <path fill="#4285F4" d="M45.1 24.5c0-1.6-.1-3.1-.4-4.5H24v8.5h11.8c-.5 2.7-2 5-4.4 6.6v5.5h7.1c4.2-3.8 6.6-9.5 6.6-16.1z" />
      <path fill="#34A853" d="M24 46c6 0 11-2 14.6-5.4l-7.1-5.5c-2 1.3-4.5 2.1-7.5 2.1-5.8 0-10.7-3.9-12.4-9.750H4.3v5.7C7.9 40.9 15.4 46 24 46z" />
      <path fill="#FBBC05" d="M11.6 27.45c-.45-1.3-.7-2.7-.7-4.15s.25-2.85.7-4.15V13.4H4.3A22 22 0 0 0 2 23.3c0 3.55.85 6.9 2.3 9.9l7.3-5.75z" />
      <path fill="#EA4335" d="M24 10.2c3.3 0 6.2 1.1 8.5 3.3l6.3-6.3C35 3.6 30 1.6 24 1.6 15.4 1.6 7.9 6.7 4.3 13.4l7.3 5.75C13.3 14.1 18.2 10.2 24 10.2z" />
    </svg>
  );
}
