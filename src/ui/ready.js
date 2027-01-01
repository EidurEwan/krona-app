import { createContext, useContext } from 'react';

// True once the loading screen has started to reveal the app. Native glass reads it to draw itself
// afresh at that moment: iOS blur and Liquid Glass don't draw if they first appear while the page
// around them is still fading in from transparent. Defaults to true, so anything outside just works.
export const RevealContext = createContext(true);
export const useRevealed = () => useContext(RevealContext);
