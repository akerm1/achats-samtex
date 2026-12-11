const fs = require('fs');
let c = fs.readFileSync('src/screens/bills/index.js', 'utf8');
const oldLine = 'const displayPhoto = bill.photoHQ || bill.photo || " \';
const newLine = 'const displayPhoto = bill.photoHQ || bill.photo || \\';
c = c.replace(oldLine, newLine);
fs.writeFileSync('src/screens/bills/index.js', c);
console.log('ok');
