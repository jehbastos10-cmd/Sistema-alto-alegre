// Gera os ícones PNG do PWA a partir de public/img/icon.svg (sharp precisa estar instalado).
const sharp = require('sharp');
const path = require('path');

const src = path.join(__dirname, '..', 'public', 'img', 'icon.svg');
const out = size => path.join(__dirname, '..', 'public', 'img', `icon-${size}.png`);

(async () => {
  for (const size of [180, 192, 512]) {
    await sharp(src, { density: 300 }).resize(size, size).png().toFile(out(size));
    console.log('gerado', out(size));
  }
})();
