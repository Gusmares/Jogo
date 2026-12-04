Add-Type -AssemblyName System.Drawing
$tiles=@{}
$values=[System.Collections.Generic.List[int]]::new()
$zoom=12
$world=256*[Math]::Pow(2,$zoom)
$lat0=-22.94
$lon0=-43.235
$size=97
$step=225
try {
  for($z=0;$z -lt $size;$z++){
    $lat=$lat0-($z-48)*$step/111195
    $rad=$lat*[Math]::PI/180
    $py=[int][Math]::Floor((1-[Math]::Asinh([Math]::Tan($rad))/[Math]::PI)/2*$world)
    for($x=0;$x -lt $size;$x++){
      $lon=$lon0+($x-48)*$step/(111195*[Math]::Cos($lat0*[Math]::PI/180))
      $px=[int][Math]::Floor(($lon+180)/360*$world)
      $tx=$px -shr 8
      $ty=$py -shr 8
      $key="$tx/$ty"
      if(!$tiles.ContainsKey($key)){
        $url="https://elevation-tiles-prod.s3.amazonaws.com/terrarium/$zoom/$key.png"
        $client=[Net.Http.HttpClient]::new()
        try {
          $body=$client.GetByteArrayAsync($url).GetAwaiter().GetResult()
          $stream=[IO.MemoryStream]::new($body)
          $tiles[$key]=@($stream,[Drawing.Bitmap]::new($stream))
        } finally {$client.Dispose()}
      }
      $pixel=$tiles[$key][1].GetPixel(($px -band 255),($py -band 255))
      $values.Add([int][Math]::Round($pixel.R*256+$pixel.G+$pixel.B/256-32768))
    }
  }
  $m=$values | Measure-Object -Minimum -Maximum
  if($m.Minimum -gt 5 -or $m.Maximum -lt 500){throw 'Altitude fora da faixa esperada para a amostra.'}
  $rows=for($i=0;$i -lt $size;$i++){ '  '+(($values.GetRange($i*$size,$size)) -join ',') }
  @(
    '// Mapzen Terrain Tiles (Terrarium, z12). https://registry.opendata.aws/terrain-tiles/'
    '// Recorte do Rio de Janeiro, altitude em metros, 225 m entre amostras. Linhas de norte para sul.'
    "const elevacaoRio = {lat:$lat0,lon:$lon0,tamanho:$size,passo:$step,altitudes:["
    ($rows -join ",`n")
    ']};'
  ) | Set-Content -Encoding utf8 design/ilha-do-vale-do-sul/elevacao-rio.js
  "$($tiles.Count) tiles; $($values.Count) samples; $($m.Minimum)-$($m.Maximum) m"
} finally {
  foreach($tile in $tiles.Values){$tile[1].Dispose();$tile[0].Dispose()}
}

