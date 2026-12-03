import { element } from './dom.js';
import { download } from './download.js';
export function exportsPanel(files) {
    document.querySelector('#exports').replaceChildren(...files.map(file => {
        const button = element('button', file.label);
        button.type = 'button';
        button.onclick = () => download(file);
        return button;
    }));
}
