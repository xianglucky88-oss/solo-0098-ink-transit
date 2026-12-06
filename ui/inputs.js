import { readSource } from './read-source.js';
export function bind(apply, sample, fillSample, feedback) {
    const editor = document.querySelector('#source-text');
    const file = document.querySelector('#source-file');
    document.querySelector('#apply').onclick = () => {
        try {
            apply(JSON.parse(editor.value));
        }
        catch (error) {
            feedback(error.message);
        }
    };
    file.onchange = async () => {
        const selected = file.files[0];
        if (!selected)
            return;
        try {
            apply(await readSource(selected));
        }
        catch (error) {
            feedback(error.message);
        }
        finally {
            file.value = '';
        }
    };
    document.querySelector('#reset').onclick = () => apply(sample());
    document.querySelector('#reset-fill').onclick = () => apply(fillSample());
}
