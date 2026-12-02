const PDF_EXPORT_SELECTOR = '[data-pdf-export="true"]';

export const createPdfExportRoot = ({
  direction = 'rtl',
  fontFamily = 'Arial, sans-serif',
  minimumHeight = 720,
} = {}) => {
  const root = document.createElement('div');
  root.setAttribute('data-pdf-export', 'true');
  root.dir = direction;
  Object.assign(root.style, {
    // html2pdf measures its temporary container from normal-flow content.
    // Absolute/fixed roots collapse that container to 0px and produce a blank PDF.
    position: 'relative',
    left: '0',
    top: '0',
    boxSizing: 'border-box',
    // A4 landscape minus 8 mm margins on both sides is about 1062 CSS px.
    // Stay just inside that html2pdf capture width to avoid right-edge crop.
    width: '1060px',
    maxWidth: '1060px',
    minHeight: `${minimumHeight}px`,
    overflow: 'visible',
    zIndex: '1',
    opacity: '1',
    visibility: 'hidden',
    pointerEvents: 'none',
    background: '#ffffff',
    color: '#17251f',
    fontFamily,
    padding: '28px',
    unicodeBidi: 'plaintext',
  });
  return root;
};

export const preparePdfClone = (clonedDocument) => {
  clonedDocument.querySelectorAll(PDF_EXPORT_SELECTOR).forEach((clonedRoot) => {
    Object.assign(clonedRoot.style, {
      position: 'relative',
      left: '0',
      top: '0',
      boxSizing: 'border-box',
      width: '1060px',
      maxWidth: '1060px',
      maxHeight: 'none',
      overflow: 'visible',
      opacity: '1',
      visibility: 'visible',
      zIndex: '1',
      pointerEvents: 'auto',
    });
  });
};
