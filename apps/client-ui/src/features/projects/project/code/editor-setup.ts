import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from "@codemirror/autocomplete";
import {
  copyLineDown,
  defaultKeymap,
  deleteLine,
  history,
  historyKeymap,
  indentWithTab,
  toggleComment,
} from "@codemirror/commands";
import { css } from "@codemirror/lang-css";
import { go } from "@codemirror/lang-go";
import { html } from "@codemirror/lang-html";
import { java } from "@codemirror/lang-java";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { php } from "@codemirror/lang-php";
import { rust } from "@codemirror/lang-rust";
import { python } from "@codemirror/lang-python";
import { xml } from "@codemirror/lang-xml";
import { yaml } from "@codemirror/lang-yaml";
import {
  HighlightStyle,
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  StreamLanguage,
  syntaxHighlighting,
} from "@codemirror/language";
import { csharp } from "@codemirror/legacy-modes/mode/clike";
import { ruby } from "@codemirror/legacy-modes/mode/ruby";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import {
  gotoLine,
  highlightSelectionMatches,
  openSearchPanel,
  searchKeymap,
} from "@codemirror/search";
import { EditorState, type Extension } from "@codemirror/state";
import {
  EditorView,
  crosshairCursor,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { completionExtensions } from "./completions";

/** C#, Ruby and TOML have no Lezer grammar: CodeMirror's stream modes, made once. */
const csharpLanguage = StreamLanguage.define(csharp);
const rubyLanguage = StreamLanguage.define(ruby);
const tomlLanguage = StreamLanguage.define(toml);

/** The language support for a file, by its extension (or its name: Gemfile, Rakefile). */
export function languageFor(path: string): Extension | null {
  const name = path.split("/").pop()?.toLowerCase() ?? "";
  const ext = name.includes(".") ? name.split(".").pop()! : name;
  switch (ext) {
    case "js":
    case "mjs":
    case "cjs":
    case "jsx":
      return javascript({ jsx: true });
    case "ts":
    case "mts":
    case "cts":
      return javascript({ typescript: true });
    case "tsx":
      return javascript({ typescript: true, jsx: true });
    case "json":
    case "jsonc":
    case "webmanifest":
      return json();
    case "css":
    case "scss":
    case "less":
      return css();
    case "html":
    case "htm":
    case "vue":
    case "svelte":
    case "astro":
      return html();
    case "md":
    case "mdx":
    case "markdown":
      return markdown();
    case "php":
    case "phtml":
      return php();
    case "rs":
      return rust();
    case "py":
      return python();
    case "go":
      return go();
    case "java":
      return java();
    case "cs":
    case "csx":
      return csharpLanguage;
    case "rb":
    case "ru":
    case "rake":
    case "gemspec":
    case "gemfile":
    case "rakefile":
      return rubyLanguage;
    // Project files (.csproj, pom.xml) and other XML.
    case "xml":
    case "csproj":
    case "fsproj":
    case "vbproj":
    case "props":
    case "targets":
    case "config":
    case "xaml":
    case "svg":
      return xml();
    // Cargo.toml, pyproject.toml, rust-toolchain.toml …
    case "toml":
      return tomlLanguage;
    case "yml":
    case "yaml":
      return yaml();
    default:
      return null;
  }
}

/** Token colors come from CSS classes (theme.css) so they follow light and dark mode. */
const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword], class: "cm-t-keyword" },
  { tag: [t.string, t.special(t.string), t.regexp], class: "cm-t-string" },
  { tag: [t.number, t.bool, t.null, t.atom], class: "cm-t-number" },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], class: "cm-t-comment" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], class: "cm-t-function" },
  { tag: [t.typeName, t.className, t.namespace], class: "cm-t-type" },
  { tag: [t.propertyName, t.attributeName], class: "cm-t-property" },
  { tag: [t.tagName, t.heading], class: "cm-t-tag" },
  { tag: [t.definition(t.variableName), t.variableName], class: "cm-t-variable" },
  { tag: [t.operator, t.punctuation, t.bracket], class: "cm-t-punct" },
  { tag: [t.link, t.url], class: "cm-t-link" },
  { tag: t.strong, fontWeight: "600" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.invalid, class: "cm-t-invalid" },
]);

const theme = EditorView.theme({
  "&": {
    height: "100%",
    fontSize: "var(--code-font-size)",
    backgroundColor: "transparent",
    color: "var(--foreground)",
  },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.6" },
  ".cm-content": { caretColor: "var(--primary)", padding: "8px 0" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--primary)", borderLeftWidth: "2px" },
  ".cm-gutters": {
    backgroundColor: "transparent",
    color: "color-mix(in srgb, var(--muted-foreground) 70%, transparent)",
    border: "none",
  },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 12px 0 16px", minWidth: "3ch" },
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--foreground) 3.5%, transparent)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--foreground)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
    backgroundColor: "color-mix(in srgb, var(--primary) 22%, transparent) !important",
  },
  ".cm-selectionMatch": { backgroundColor: "color-mix(in srgb, var(--primary) 12%, transparent)" },
  ".cm-matchingBracket": {
    backgroundColor: "color-mix(in srgb, var(--primary) 16%, transparent)",
    outline: "none",
  },
  ".cm-foldGutter .cm-gutterElement": { padding: "0 4px", cursor: "pointer" },
  ".cm-panels": {
    backgroundColor: "var(--card)",
    color: "var(--foreground)",
    borderColor: "var(--border)",
  },
  ".cm-panels.cm-panels-top": { borderBottom: "1px solid var(--border)" },
  ".cm-search": { fontFamily: "var(--font-sans)", fontSize: "12px", padding: "6px 8px" },
  ".cm-textfield": {
    border: "1px solid var(--input)",
    borderRadius: "6px",
    backgroundColor: "var(--background)",
    color: "var(--foreground)",
    padding: "2px 6px",
  },
  ".cm-button": {
    backgroundImage: "none",
    backgroundColor: "var(--secondary)",
    border: "1px solid var(--border)",
    borderRadius: "6px",
    color: "var(--foreground)",
  },
  ".cm-tooltip": {
    border: "1px solid var(--border)",
    borderRadius: "8px",
    backgroundColor: "var(--popover)",
    color: "var(--popover-foreground)",
    overflow: "hidden",
  },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: "color-mix(in srgb, var(--primary) 18%, transparent)",
    color: "var(--foreground)",
  },
});

/** Editor extensions for one file. `onSave` runs on Ctrl/⌘+S. */
export function editorExtensions(opts: {
  path: string;
  readOnly: boolean;
  /** The app's dependency names, offered inside imports. */
  packages?: readonly string[];
  onSave(): void;
  onChange(state: EditorState, docChanged: boolean): void;
}): Extension[] {
  const language = languageFor(opts.path);
  return [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    foldGutter(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    indentOnInput(),
    syntaxHighlighting(highlight),
    bracketMatching(),
    closeBrackets(),
    autocompletion({ activateOnTypingDelay: 60, maxRenderedOptions: 80 }),
    ...completionExtensions(opts.path, opts.packages ?? []),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    keymap.of([
      {
        key: "Mod-s",
        preventDefault: true,
        run: () => {
          opts.onSave();
          return true;
        },
      },
      // VS Code bindings that CodeMirror's default keymaps don't have (or bind differently).
      { key: "Mod-g", preventDefault: true, run: gotoLine },
      { key: "Mod-h", preventDefault: true, run: openSearchPanel },
      { key: "Mod-/", preventDefault: true, run: toggleComment },
      { key: "Mod-Shift-k", preventDefault: true, run: deleteLine },
      { key: "Mod-Shift-d", preventDefault: true, run: copyLineDown },
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...foldKeymap,
      ...completionKeymap,
      indentWithTab,
    ]),
    theme,
    ...(language ? [language] : []),
    EditorState.readOnly.of(opts.readOnly),
    EditorView.editable.of(!opts.readOnly),
    EditorView.updateListener.of((update) => {
      if (update.docChanged || update.selectionSet) opts.onChange(update.state, update.docChanged);
    }),
  ];
}
