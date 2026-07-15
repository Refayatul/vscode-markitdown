import * as vscode from 'vscode';
import * as cp from 'child_process';
import * as path from 'path';

/**
 * Run a shell command and return stdout, or throw on failure.
 */
function execCommand(command: string): Promise<string> {
    return new Promise((resolve, reject) => {
        cp.exec(command, (error, stdout, stderr) => {
            if (error) {
                (error as any).stderr = stderr;
                reject(error);
            } else {
                resolve(stdout);
            }
        });
    });
}

/**
 * Check whether a command string results in "not found" type error.
 */
function isNotFoundError(error: any): boolean {
    const msg = (error.message || '').toLowerCase();
    const stderr = (error.stderr || '').toLowerCase();
    return (
        msg.includes('not found') ||
        msg.includes('not recognized') ||
        stderr.includes('not found') ||
        stderr.includes('not recognized') ||
        error.code === 127 ||
        error.code === 'ENOENT'
    );
}

export function activate(context: vscode.ExtensionContext) {
    console.log('vscode-markitdown extension is now active!');

    const convertDisposable = vscode.commands.registerCommand('markitdown.convert', async (uri?: vscode.Uri) => {
        // Resolve input file URI from context menu or active editor
        let targetUri = uri;
        if (!targetUri) {
            targetUri = vscode.window.activeTextEditor?.document.uri;
        }

        if (!targetUri || targetUri.scheme !== 'file') {
            vscode.window.showErrorMessage('MarkItDown: Please select a valid local file to convert.');
            return;
        }

        const inputFilePath = targetUri.fsPath;
        const parsedPath = path.parse(inputFilePath);

        if (parsedPath.ext.toLowerCase() === '.md') {
            vscode.window.showWarningMessage('MarkItDown: The selected file is already a Markdown file.');
            return;
        }

        const outputFilePath = path.join(parsedPath.dir, `${parsedPath.name}.md`);

        // Load configuration
        const config = vscode.workspace.getConfiguration('markitdown');
        const cliPath = config.get<string>('cliPath') || 'markitdown';
        const pythonPath = config.get<string>('pythonPath') || 'python';
        const usePythonModule = config.get<boolean>('usePythonModule') || false;

        // python -m markitdown is the primary: it always uses the correct Python
        // (mirrors how 'python -m pip install' is safer than just 'pip install')
        const primaryCommand = usePythonModule
            ? `"${cliPath}" "${inputFilePath}" -o "${outputFilePath}"`
            : `"${pythonPath}" -m markitdown "${inputFilePath}" -o "${outputFilePath}"`;

        // Fallback: bare CLI (for cases where markitdown is explicitly on PATH)
        const fallbackCommand = `"${cliPath}" "${inputFilePath}" -o "${outputFilePath}"`;

        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: `Converting ${parsedPath.base} to Markdown...`,
            cancellable: false
        }, async () => {
            let usedFallback = false;

            try {
                // Try the primary command first
                await execCommand(primaryCommand);
            } catch (primaryError: any) {
                // If python -m markitdown failed (e.g. not found), try the bare CLI as fallback
                if (!usePythonModule && isNotFoundError(primaryError)) {
                    try {
                        usedFallback = true;
                        await execCommand(fallbackCommand);
                    } catch (fallbackError: any) {
                        // Both attempts failed — show a helpful, actionable error
                        const isStillNotFound = isNotFoundError(fallbackError);
                        const msg = isStillNotFound
                            ? `MarkItDown: 'markitdown' and 'python -m markitdown' were both not found.\n\nPlease install it with:\n  pip install "markitdown[all]"\n\nOr set the CLI path in Settings → MarkItDown.`
                            : `MarkItDown conversion failed: ${(fallbackError as any).stderr || fallbackError.message}`;
                        vscode.window.showErrorMessage(msg);
                        return;
                    }
                } else {
                    // Primary failed for a non-"not found" reason (e.g. unsupported format, file missing)
                    const msg = isNotFoundError(primaryError)
                        ? `MarkItDown: CLI not found. Please install it with:\n  pip install "markitdown[all]"`
                        : `MarkItDown failed: ${primaryError.stderr || primaryError.message}`;
                    vscode.window.showErrorMessage(msg);
                    return;
                }
            }

            // Success — open the .md file beside the current editor
            try {
                const outputUri = vscode.Uri.file(outputFilePath);
                const document = await vscode.workspace.openTextDocument(outputUri);
                await vscode.window.showTextDocument(document, vscode.ViewColumn.Beside);
                const hint = usedFallback ? ' (via markitdown CLI)' : ' (via python -m markitdown)';
                vscode.window.showInformationMessage(`✅ Converted to ${parsedPath.name}.md${hint}`);
            } catch (e: any) {
                vscode.window.showErrorMessage(`MarkItDown: Conversion succeeded but failed to open the output file: ${e.message}`);
            }
        });
    });

    context.subscriptions.push(convertDisposable);
}

export function deactivate() {}

