// Desktop styles are plain CSS and do not use the web app's Tailwind pipeline.
// Without this file, Vite on Windows walks past apps/desktop and loads the root
// postcss.config.mjs, whose @tailwindcss/postcss plugin is a root dependency that
// the desktop-only `npm ci --prefix apps/desktop` install does not provide.
export default {
  plugins: {},
};
