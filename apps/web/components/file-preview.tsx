/** A GYM.md file shown as a file: a filename tab over monospace text. */
export function FilePreview({ filename, text, label }: { filename: string; text: string; label?: string }) {
  let inFrontmatter = false;
  const lines = text.split('\n').map((line, index) => {
    let kind = 'line';
    if (line === '---') {
      inFrontmatter = !inFrontmatter;
      kind = 'rule';
    } else if (inFrontmatter) {
      kind = 'meta';
    } else if (line.startsWith('#')) {
      kind = 'heading';
    } else if (line === '…') {
      kind = 'more';
    }
    return (
      <span key={index} className={`file-${kind}`}>
        {line}
        {'\n'}
      </span>
    );
  });
  return (
    <figure className="file" aria-label={label ?? filename}>
      <figcaption className="file-tab">{filename}</figcaption>
      <pre className="file-body" tabIndex={0}>
        {lines}
      </pre>
    </figure>
  );
}
