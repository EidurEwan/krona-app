// Builds the web version into dist/, ready for GitHub Pages. Run by `npm run deploy`.
import { execSync } from 'node:child_process';
import { copyFileSync, writeFileSync } from 'node:fs';

execSync('npx expo export --platform web', { stdio: 'inherit', env: { ...process.env, KRONA_WEB_BASE: '/krona-app' } });
// Pages shows 404.html for addresses it doesn't know, so reloading on /budget still opens the app.
copyFileSync('dist/index.html', 'dist/404.html');
// Expo keeps the fonts under assets/node_modules, which the project's own .gitignore would leave out of the
// published branch. An empty one takes its place.
writeFileSync('dist/.gitignore', '');
