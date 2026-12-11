$f = 'src/screens/bills/index.js'
$c = gc $f -Raw
$old = 'const displayPhoto = bill.photoHQ || bill.photo || " \'
$new = 'const displayPhoto = bill.photoHQ || bill.photo || \\'
$c = $c -replace [regex]::Escape($old), $new
sc $f $c -Encoding utf8
'ok'
