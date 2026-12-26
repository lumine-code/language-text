const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const packagePath = (name) => {
  const sibling = path.resolve(__dirname, "../../..", name);
  return fs.existsSync(sibling) ? sibling : name;
};

describe("Plain Text without injections", () => {
  let editor;

  beforeEach(async () => {
    await lumine.packages.activatePackage(packagePath("language-text"));
    await lumine.packages.activatePackage(packagePath("language-todo"));
  });

  afterEach(() => editor?.destroy());

  it("keeps annotation markers and links plain with their grammars loaded", async () => {
    await lumine.packages.activatePackage(packagePath("language-hyperlink"));
    editor = await lumine.workspace.open();
    editor.setGrammar(lumine.grammars.grammarForScopeName("text.plain"));
    editor.setText(
      "ordinary prose\nTODO finish this line\nFIXME CHANGED XXX IDEA HACK NOTE REVIEW NB BUG QUESTION COMBAK TEMP DEBUG OPTIMIZE WARNING\nhttps://example.com\n",
    );
    await editor.whenGrammarSettled();
    assert.deepEqual(editor.languageMode.getAllInjectionLayers(), []);
    for (const row of [0, 1, 2, 3]) {
      assert.deepEqual(editor.scopeDescriptorForBufferPosition([row, 0]).getScopesArray(), [
        "text.plain",
        "meta.paragraph.text",
      ]);
    }

    editor.setTextInBufferRange(
      [
        [0, 0],
        [0, 0],
      ],
      "TODO https://example.com\n",
    );
    await editor.whenGrammarSettled();
    assert.deepEqual(editor.languageMode.getAllInjectionLayers(), []);
    assert.deepEqual(editor.scopeDescriptorForBufferPosition([0, 0]).getScopesArray(), [
      "text.plain",
      "meta.paragraph.text",
    ]);
  });
});
