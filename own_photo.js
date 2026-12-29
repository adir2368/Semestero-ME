// A student's own photo as the profile picture. It stays on this device: it has a key of its own, outside the saved record, so the cloud,
// the Wi-Fi sync, the backup file and the reports never hold it. Other devices show the symbol. The photo is drawn again as a small square,
// which also drops what the camera wrote into the file, such as the place where it was taken.
(function () {
    const SIZE = 192, QUALITY = 0.85; // 192 px is sharp in every place that shows it, and takes about 10 KB
    const keyOf = uid => 'semestero_own_photo_' + uid;
    const isPhoto = value => /^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/.test(value || '');

    function of(uid) { try { const value = localStorage.getItem(keyOf(uid)); return isPhoto(value) ? value : ''; } catch (e) { return ''; } }
    function put(uid, value) { if (!isPhoto(value)) throw new Error('unreadable'); try { localStorage.setItem(keyOf(uid), value); } catch (e) { throw new Error('full'); } }
    function remove(uid) { try { localStorage.removeItem(keyOf(uid)); } catch (e) {} }
    const html = uid => { const photo = of(uid); return photo ? `<img src="${photo}" class="own-photo" alt="">` : ''; };

    // Throws 'unreadable' when the browser can't open the file as a picture, and 'full' when there is no room to save it
    async function save(uid, file) {
        const url = URL.createObjectURL(file), image = new Image();
        try {
            image.src = url;
            try { await image.decode(); } catch (e) { throw new Error('unreadable'); }
            const { naturalWidth: width, naturalHeight: height } = image, side = Math.min(width, height);
            if (!side) throw new Error('unreadable');
            const canvas = document.createElement('canvas'); canvas.width = canvas.height = SIZE;
            const pen = canvas.getContext('2d'); pen.imageSmoothingQuality = 'high';
            pen.fillStyle = '#fff'; pen.fillRect(0, 0, SIZE, SIZE); // behind a see-through picture
            pen.drawImage(image, (width - side) / 2, (height - side) / 3, side, side, 0, 0, SIZE, SIZE); // in an upright photo the face is above the middle
            put(uid, canvas.toDataURL('image/jpeg', QUALITY));
        } finally { URL.revokeObjectURL(url); }
    }
    window.OwnPhoto = { of, put, remove, html, save };
})();
