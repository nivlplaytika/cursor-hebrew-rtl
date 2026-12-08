const vscode = require("vscode");
const { applyToTree } = require("./src/patch");

function report(result, silentIfUnchanged) {
  if (result.changed) {
    return vscode.window
      .showInformationMessage("Hebrew RTL is ready. Reload Cursor to use it.", "Reload Window")
      .then((choice) => {
        if (choice === "Reload Window") {
          return vscode.commands.executeCommand("workbench.action.reloadWindow");
        }
      });
  }
  if (!result.supported || result.reason) {
    return vscode.window.showWarningMessage(
      result.reason || "Hebrew RTL does not support this Cursor version yet."
    );
  }
  if (!silentIfUnchanged) {
    return vscode.window.showInformationMessage("Hebrew RTL is already active.");
  }
}

function safeApply(root) {
  try {
    return applyToTree(root);
  } catch (error) {
    return {
      changed: false,
      supported: false,
      reason: error && error.message ? error.message : String(error),
    };
  }
}

function activate(context) {
  const root = vscode.env.appRoot;
  context.subscriptions.push(
    vscode.commands.registerCommand("hebrewRtl.apply", () => report(safeApply(root), false))
  );
  const result = safeApply(root);
  if (result.changed) {
    report(result, true);
  }
}

function deactivate() {}

module.exports = { activate, deactivate };
