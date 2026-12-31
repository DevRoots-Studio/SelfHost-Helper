/**
 * Hand a file to the person: as a browser download, or where there are none (the Android app)
 * through the system's "Save to". False if they chose not to save it.
 */
export async function saveFile(file: Blob, name: string): Promise<boolean> {
  if (window.selfhost?.saveFile) return window.selfhost.saveFile(file, name);
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // After the download has started.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}
