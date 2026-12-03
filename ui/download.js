export function download(file) {
    const link = document.createElement('a');
    const url = URL.createObjectURL(new Blob([file.body], { type: file.type }));
    link.href = url;
    link.download = file.name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
}
