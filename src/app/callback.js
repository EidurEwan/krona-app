import { Redirect } from 'expo-router';

// The bank login returns to krona://callback. The in-app browser session normally
// catches it first; if the link opens the app directly instead, land somewhere useful.
export default function Callback() {
  return <Redirect href="/tools" />;
}
