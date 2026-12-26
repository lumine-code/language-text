const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

describe("Plain Text sample fixture", () => {
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-todo");
    await lumine.packages.activatePackage("language-text");
  });

  it("parses prose without injecting annotation or link grammars", async () => {
    const editor = await lumine.workspace.open(
      path.join(__dirname, "../../spec/fixtures", "sample.txt"),
    );
    const languageMode = editor.getBuffer().getLanguageMode();
    await languageMode.ready;
    await editor.whenGrammarSettled();

    assert.equal(editor.getGrammar().scopeName, "text.plain");
    assert.equal(
      editor.getSyntaxNodeAtBufferPosition([0, 0], (node) => node.type === "document").hasError,
      false,
    );
    assert.deepEqual(languageMode.getAllInjectionLayers(), []);
    assert.deepEqual(editor.scopeDescriptorForBufferPosition([4, 0]).getScopesArray(), [
      "text.plain",
      "meta.paragraph.text",
    ]);
  });
});
