# Локальний відтворювач: піднімає tail, через 10 с шле синтетичний апдейт
# і показує лог помилки з воркера.
# Використання: powershell -File scripts\debug-tail.ps1 [команда] [chat_id]
$ErrorActionPreference = 'Stop'
$root = 'C:\Users\kikik.KIKIK-PC\AppData\Local\Temp\opencode\weather-bots'
Set-Location $root

$command = if ($args.Count -ge 1) { $args[0] } else { '/start' }
$chatId = if ($args.Count -ge 2) { $args[1] } else { '478961177' }

$secrets = Get-Content '.secrets.local.json' | ConvertFrom-Json

$job = Start-Job -ScriptBlock {
  param($url, $secret, $cmd, $chat)
  Start-Sleep -Seconds 12
  $body = "{`"update_id`":999995,`"message`":{`"message_id`":900020,`"date`":1795752000,`"chat`":{`"id`":$chat,`"type`":`"private`"},`"from`":{`"id`":$chat,`"is_bot`":false,`"first_name`":`"Test`",`"language_code`":`"uk`"},`"text`":`"$cmd`"}}"
  try {
    (Invoke-WebRequest -Uri $url -Method POST -Body $body -ContentType 'application/json' -Headers @{'X-Telegram-Bot-Api-Secret-Token' = $secret } -UseBasicParsing).Content
  } catch {
    "ERR: $($_.Exception.Message)"
  }
} -ArgumentList 'https://rain-alert-bot.kikikiska.workers.dev/webhook', $secrets.WEBHOOK_SECRET, $command, $chatId

$tail = Start-Process -FilePath 'npx.cmd' -ArgumentList 'wrangler', 'tail', '--config', 'wrangler.rain.toml', '--format', 'pretty' -NoNewWindow -PassThru -RedirectStandardOutput "$root\.tail.log" -RedirectStandardError "$root\.tail.err"

Start-Sleep -Seconds 40
Stop-Process -Id $tail.Id -Force -ErrorAction SilentlyContinue
Receive-Job -Job $job -Wait | Out-String
"===== TAIL OUT ====="
if (Test-Path "$root\.tail.log") { Get-Content "$root\.tail.log" -Encoding utf8 | Select-Object -Last 60 }
"===== TAIL ERR ====="
if (Test-Path "$root\.tail.err") { Get-Content "$root\.tail.err" -Encoding utf8 | Select-Object -Last 20 }
