const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("Plain Text grammar", () => {
  let grammar = null;

  beforeEach(async () => {
    await lumine.packages.activatePackage("language-todo");
    await lumine.packages.activatePackage("language-text");

    grammar = lumine.grammars.grammarForScopeName("text.plain");
  });

  it("parses the grammar", () => {
    assert.ok(grammar);
    assert.equal(grammar.scopeName, "text.plain");
    assert.equal(grammar.type, "tree-sitter");
    assert.equal(grammar.packageName, "language-text");
    assert.deepEqual(grammar.injectionNames, ["text", "plain", "plaintext"]);
  });

  async function parse(text) {
    const editor = await lumine.workspace.open();
    editor.setGrammar(grammar);
    editor.setText(text);
    await editor.languageMode.ready;
    await editor.languageMode.atTransactionEnd();
    assert.equal(
      editor.getSyntaxNodeAtBufferPosition([0, 0], (node) => node.type === "document").hasError,
      false,
    );
    return editor;
  }

  function expectDocumentShape(editor, lineCounts) {
    const root = editor.getSyntaxNodeAtBufferPosition([0, 0], (node) => !node.parent);
    assert.equal(root.type, "document");
    const paragraphs = root.descendantsOfType("paragraph");
    assert.deepEqual(
      paragraphs.map((node) => node.type),
      lineCounts.map(() => "paragraph"),
    );
    assert.deepEqual(
      paragraphs.map((paragraph) => paragraph.descendantsOfType("line").map((node) => node.type)),
      lineCounts.map((count) => Array(count).fill("line")),
    );
  }

  it("builds paragraph and line nodes for plain text", async () => {
    const editor = await parse("first\nsecond\n\nthird\n\t \nfourth");
    expectDocumentShape(editor, [2, 1, 1]);
  });

  it("accepts empty text, whitespace, Unicode, punctuation, and every line ending", async () => {
    const cases = [
      ["", []],
      [" \t ", []],
      ["Zażółć gęślą jaźń 🙂 — []{}() / \\ \" ' …", [1]],
      ["first\r\nsecond\r\n\r\nthird\r\n", [2, 1]],
      ["first\rsecond\r\rthird\r", [2, 1]],
    ];
    for (const [text, lineCounts] of cases) {
      const editor = await parse(text);
      expectDocumentShape(editor, lineCounts);
    }
  });

  it("parses a very long line without errors", async () => {
    const editor = await parse("plain text ".repeat(100000));
    expectDocumentShape(editor, [1]);
  });

  it("preserves paragraph nodes and scopes when appending past hidden line groups", async () => {
    const editor = await parse("paragraph line\n".repeat(129));
    expectDocumentShape(editor, [129]);

    editor.setCursorBufferPosition(editor.getBuffer().getEndPosition());
    editor.insertText("last line");
    await editor.languageMode.atTransactionEnd();

    expectDocumentShape(editor, [130]);
    assert.ok(
      editor
        .scopeDescriptorForBufferPosition([129, 0])
        .getScopesArray()
        .includes("meta.paragraph.text"),
    );
    assert.equal(
      editor.getSyntaxNodeAtBufferPosition([0, 0], (node) => node.type === "document").hasError,
      false,
    );
  });

  it("preserves the standard plain-text paragraph scope", async () => {
    const editor = await parse("Plain text paragraph.\n");

    assert.ok(
      editor
        .scopeDescriptorForBufferPosition([0, 0])
        .getScopesArray()
        .includes("meta.paragraph.text"),
    );
  });

  it("preserves paragraph boundaries and scopes across hidden document groups", async () => {
    const count = 129;
    const editor = await parse("paragraph\n\n".repeat(count));
    expectDocumentShape(editor, Array(count).fill(1));
    for (const index of [0, 64, count - 1]) {
      editor.getBuffer().setTextInRange(
        [
          [index * 2, 0],
          [index * 2, 1],
        ],
        "P",
      );
      await editor.languageMode.atTransactionEnd();
      expectDocumentShape(editor, Array(count).fill(1));
      assert.ok(
        editor
          .scopeDescriptorForBufferPosition([index * 2, 0])
          .getScopesArray()
          .includes("meta.paragraph.text"),
      );
    }
  });

  it("keeps TODO markers and similar words as ordinary prose", async () => {
    const editor = await parse("TODO fix this\nxTODO\nTODOs\nsubTODO\n");
    assert.deepEqual(editor.languageMode.getAllInjectionLayers(), []);
    for (const row of [0, 1, 2, 3]) {
      assert.deepEqual(editor.scopeDescriptorForBufferPosition([row, 0]).getScopesArray(), [
        "text.plain",
        "meta.paragraph.text",
      ]);
    }
  });
});
