const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

describe("Plain Text parse boundaries in the editor", () => {
  let editor;

  beforeEach(async () => {
    for (const name of ["language-text", "language-todo", "language-javascript"]) {
      await lumine.packages.activatePackage(path.resolve(__dirname, "../../..", name));
    }
  });

  afterEach(() => editor?.destroy());

  const scopesAt = (point) => editor.scopeDescriptorForBufferPosition(point).getScopesArray();

  async function editWithCounters(t, layer, range) {
    const mode = editor.getBuffer().getLanguageMode();
    const queryBudget = mode.queryBudget;
    // Measure parser work independently of the host's query deadline.
    mode.queryBudget = { ...queryBudget, now: () => 0 };
    const parser = mode.getOrCreateParserForLanguage(layer.language);
    let steps = 0,
      consumed = 0;
    parser.setLogger((message) => {
      if (message.startsWith("process")) steps++;
      if (message.startsWith("consume")) consumed++;
    });
    const calls = [];
    const spies = ["parse", "parseAsync"].map((method) => {
      const original = mode[method].bind(mode);
      return t.mock.method(mode, method, (language, oldTree, ranges, options) => {
        if (language === layer.language && oldTree) calls.push(ranges);
        return original(language, oldTree, ranges, options);
      });
    });
    try {
      editor.setTextInBufferRange(range, "\n");
      await editor.whenGrammarSettled();
    } finally {
      mode.queryBudget = queryBudget;
      parser.setLogger(null);
      for (const spy of spies) spy.mock.restore();
    }
    assert.ok(steps > 0);
    assert.ok(consumed > 0);
    assert.ok(steps < 4096);
    assert.ok(consumed < 8192);
    assert.ok(calls.length > 0);
    const hints = calls.at(-1);
    assert.equal(layer.parseBoundaryLimitedReason, null);
    assert.equal(Array.isArray(hints), true);
    assert.ok(hints.length > 1);
    for (let index = 1; index < hints.length; index++) {
      assert.equal(hints[index - 1].endIndex, hints[index].startIndex);
    }
    assert.equal(layer.tree.rootNode.hasError, false);
    return hints;
  }

  it(
    "keeps the first Enter local in a 1 MiB paragraph without injecting TODO",
    { timeout: 60000 },
    async (t) => {
      const rows = Math.ceil(1048576 / 5);
      const body = `${"line\n".repeat(rows)}TODO retained\n`;
      editor = await lumine.workspace.open();
      editor.setGrammar(lumine.grammars.grammarForScopeName("text.plain"));
      editor.setText(body);
      await editor.whenGrammarSettled();
      const layer = editor.languageMode.rootLanguageLayer;
      assert.notEqual(layer.queries.parseBoundariesQuery, undefined);
      assert.deepEqual(editor.languageMode.getAllInjectionLayers(), []);
      assert.deepEqual(scopesAt([rows, 0]), ["text.plain", "meta.paragraph.text"]);

      const hints = await editWithCounters(t, layer, [
        [0, 2],
        [0, 2],
      ]);
      assert.equal(hints[0].startIndex, 0);
      assert.equal(hints.at(-1).endIndex, editor.getBuffer().getLength());
      const root = editor.getSyntaxNodeAtBufferPosition([0, 0], (node) => !node.parent);
      assert.equal(root.endIndex, body.length + 1);
      assert.equal(root.descendantsOfType("paragraph").length, 1);
      assert.equal(
        editor.getSyntaxNodeAtBufferPosition([0, 0], (node) => node.type === "line").text,
        "li",
      );
      assert.equal(
        editor.getSyntaxNodeAtBufferPosition([1, 0], (node) => node.type === "line").text,
        "ne",
      );
      assert.ok(scopesAt([0, 0]).includes("meta.paragraph.text"));
      assert.deepEqual(editor.languageMode.getAllInjectionLayers(), []);
      assert.deepEqual(scopesAt([rows + 1, 0]), ["text.plain", "meta.paragraph.text"]);
    },
  );

  it("preserves edited plain text when the optional boundary query times out", async (t) => {
    const body = `${"line\n".repeat(50)}TODO retained\n`;
    editor = await lumine.workspace.open();
    editor.setGrammar(lumine.grammars.grammarForScopeName("text.plain"));
    editor.setText(body);
    await editor.whenGrammarSettled();
    const mode = editor.getBuffer().getLanguageMode();
    const layer = mode.rootLanguageLayer;
    const capture = layer.getParseBoundaryCaptures.bind(layer);
    const boundaryQuery = t.mock.method(layer, "getParseBoundaryCaptures", (tree) => {
      const queryBudget = mode.queryBudget;
      let elapsed = 0;
      mode.queryBudget = { ...queryBudget, now: () => (elapsed += 25) };
      try {
        return capture(tree);
      } finally {
        mode.queryBudget = queryBudget;
      }
    });

    editor.setTextInBufferRange(
      [
        [0, 2],
        [0, 2],
      ],
      "\n",
    );
    await editor.whenGrammarSettled();

    assert.ok(boundaryQuery.mock.callCount() > 0);
    assert.equal(layer.parseBoundaryLimitedReason, "timeout");
    assert.equal(editor.getText(), `li\nne${body.slice(4)}`);
    assert.equal(layer.tree.rootNode.hasError, false);
    assert.equal(layer.tree.rootNode.endIndex, body.length + 1);
    assert.equal(layer.tree.rootNode.descendantsOfType("paragraph").length, 1);
    assert.deepEqual(mode.getAllInjectionLayers(), []);
    assert.deepEqual(scopesAt([51, 0]), ["text.plain", "meta.paragraph.text"]);
  });

  it(
    "loads boundaries in an injected plain body without splitting semantic ownership",
    { timeout: 60000 },
    async (t) => {
      const rows = Math.ceil(1048576 / 5);
      const body = `${"line\n".repeat(rows)}TODO retained\n`;
      const prefix = "const value = `";
      const host = lumine.grammars.grammarForScopeName("source.js");
      const registration = lumine.grammars.addInjectionPoint("source.js", {
        type: "template_string",
        language: () => "plain",
        content: (node) => node.descendantsOfType("string_fragment"),
        includeChildren: true,
        coverShallowerScopes: true,
      });
      try {
        editor = await lumine.workspace.open();
        editor.setGrammar(host);
        editor.setText(`${prefix}${body}\`;\n`);
        await editor.whenGrammarSettled();
        const mode = editor.getBuffer().getLanguageMode();
        let layer = mode
          .getAllInjectionLayers()
          .find((item) => item.grammar.scopeName === "text.plain");
        assert.notEqual(layer, undefined);
        assert.equal(layer.depth, 1);
        assert.notEqual(layer.queries.parseBoundariesQuery, undefined);
        assert.equal(layer.requestedQueryTypes.has("parseBoundariesQuery"), true);
        assert.equal(layer.getCurrentRanges().length, 1);
        assert.equal(editor.getTextInBufferRange(layer.getCurrentRanges()[0]), body);
        assert.deepEqual(
          mode.getAllInjectionLayers().map((item) => item.grammar.scopeName),
          ["text.plain"],
        );
        assert.ok(!scopesAt([rows, 0]).includes("storage.type.class.todo"));

        const hints = await editWithCounters(t, layer, [
          [0, prefix.length + 2],
          [0, prefix.length + 2],
        ]);
        layer = mode
          .getAllInjectionLayers()
          .find((item) => item.grammar.scopeName === "text.plain");
        const updated = `li\nne${body.slice(4)}`;
        assert.equal(hints[0].startIndex, prefix.length);
        assert.equal(hints.at(-1).endIndex, prefix.length + updated.length);
        assert.equal(layer.getCurrentRanges().length, 1);
        assert.equal(editor.getTextInBufferRange(layer.getCurrentRanges()[0]), updated);
        assert.equal(layer.tree.rootNode.descendantsOfType("paragraph").length, 1);
        assert.ok(!scopesAt([0, 0]).includes("meta.paragraph.text"));
        assert.ok(scopesAt([1, 0]).includes("meta.paragraph.text"));
        assert.ok(scopesAt([rows + 1, 0]).includes("meta.paragraph.text"));
        assert.ok(!scopesAt([rows + 1, 0]).includes("storage.type.class.todo"));
        assert.ok(!scopesAt([rows + 2, 0]).includes("meta.paragraph.text"));
        assert.deepEqual(
          mode.getAllInjectionLayers().map((item) => item.grammar.scopeName),
          ["text.plain"],
        );
      } finally {
        registration.dispose();
      }
    },
  );
});
