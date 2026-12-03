export function proof(art) {
    const host = document.querySelector('#proof');
    if (art?.svg) {
        // SVG comes exclusively from the product's geometry serializers.
        host.innerHTML = art.svg;
    }
    else if (art?.rgba) {
        const canvas = document.createElement('canvas');
        canvas.width = art.width;
        canvas.height = art.height;
        canvas.setAttribute('aria-label', art.label || '图像校样');
        const context = canvas.getContext('2d');
        context.putImageData(new ImageData(Uint8ClampedArray.from(art.rgba), art.width, art.height), 0, 0);
        host.replaceChildren(canvas);
    }
    else
        host.replaceChildren();
}
