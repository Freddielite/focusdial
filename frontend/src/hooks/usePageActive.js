import { createContext, useContext } from "react";

// False inside a tab page that is only being kept ready off screen
// (components/TabPager.jsx). For tickers and polls that needn't run there.
export const PageActive = createContext(true);
export const usePageActive = () => useContext(PageActive);
