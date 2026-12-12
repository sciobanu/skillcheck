module.exports = {
  plugins: {
    // The browser's own light-dark() follows the color-scheme Mantine sets on :root; the preset's rewrite would put
    // the :root variables of the brand style under "[data-mantine-color-scheme=dark] :root", which never matches.
    "postcss-preset-mantine": { features: { lightDarkFunction: false } },
    "postcss-simple-vars": {
      variables: {
        "mantine-breakpoint-xs": "36em",
        "mantine-breakpoint-sm": "48em",
        "mantine-breakpoint-md": "62em",
        "mantine-breakpoint-lg": "75em",
        "mantine-breakpoint-xl": "88em",
      },
    },
  },
};
