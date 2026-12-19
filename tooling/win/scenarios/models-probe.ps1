# Opens melon://videostudio in a Melon started with --remote-debugging-port=9333 and runs the speech and text-recognition
# models in that page (their files are read from the Core's /models route). Result lines go to scenario.log.
function Eval([string]$match, [string]$js) {
  $t = (Invoke-RestMethod http://127.0.0.1:9333/json) | Where-Object { $_.url -like $match } | Select-Object -First 1
  if (-not $t) { return "no target for $match" }
  $ws = New-Object System.Net.WebSockets.ClientWebSocket
  $ws.ConnectAsync([Uri]$t.webSocketDebuggerUrl, [Threading.CancellationToken]::None).Wait()
  $msg = @{ id = 1; method = "Runtime.evaluate"; params = @{ expression = $js; returnByValue = $true; awaitPromise = $true } } | ConvertTo-Json -Depth 5 -Compress
  $bytes = [Text.Encoding]::UTF8.GetBytes($msg)
  $ws.SendAsync([ArraySegment[byte]]::new($bytes), [Net.WebSockets.WebSocketMessageType]::Text, $true, [Threading.CancellationToken]::None).Wait()
  $buf = New-Object byte[] 65536; $out = ""
  do { $r = $ws.ReceiveAsync([ArraySegment[byte]]::new($buf), [Threading.CancellationToken]::None); $r.Wait(); $out += [Text.Encoding]::UTF8.GetString($buf, 0, $r.Result.Count) } while (-not $r.Result.EndOfMessage)
  $ws.Dispose()
  return $out
}
function Log([string]$s) { $s | Out-File -Append -Encoding utf8 "$run/scenario.log" }
try { Invoke-RestMethod -Method Put "http://127.0.0.1:9333/json/new?melon://videostudio/" | Out-Null } catch { Log "new tab: $_" }
Start-Sleep -Seconds 8
$b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes("C:/melon-dev/pkg/speech.mp4"))
$js = @"
(async()=>{const out=[];
try{const bin=atob('$b64');const u8=Uint8Array.from(bin,c=>c.charCodeAt(0));const blob=new Blob([u8]);
const t=await import('/assets/transcribe-C6hkAXJE.js');
const a=await t.audioOf(blob);out.push('audio '+(a&&a.length));
const t0=performance.now();const words=await t.transcribe(a,{});
out.push('whisper '+Math.round(performance.now()-t0)+'ms: '+words.map(w=>w.text).join(' '));}catch(e){out.push('WHISPER ERR '+e)}
try{const o=await import('/assets/ocr-QOEYOT6A.js');const c=document.createElement('canvas');c.width=900;c.height=120;const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,900,120);g.fillStyle='#000';g.font='30px Arial';g.fillText('Mail jane.doe@example.com now',20,60);
const t0=performance.now();const lines=await o.recognize(c);out.push('ocr '+Math.round(performance.now()-t0)+'ms: '+lines.map(l=>l.words.map(w=>w.text).join(' ')).join('|'));}catch(e){out.push('OCR ERR '+e)}
return out})()
"@
Log (Eval "melon://videostudio*" $js)
