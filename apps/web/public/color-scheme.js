// Sets the Mantine colour scheme before the app renders (what ColorSchemeScript renders for "auto").
// A file, not an inline script: the Content-Security-Policy allows only scripts from this site.
document.documentElement.dataset.mantineColorScheme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
