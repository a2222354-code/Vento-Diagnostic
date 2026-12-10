# ESP32-S3 SuperMini Wi-Fi ↔ USB KKL Мост для Vento Diagnostic

Готовая прошивка, электрическая схема и пошаговая инструкция по прошивке и сборке беспроводного диагностического адаптера на плате **ESP32-S3 SuperMini + USB KKL 409.1** для автомобиля **VW Vento 1995 1.8 ADZ (Bosch Mono-Motronic 1.2.3 + Иммобилайзер 1H0 953 257)**.

## Состав папки `esp32/`

- [`ESP32_S3_SUPERMINI_GUIDE.md`](./ESP32_S3_SUPERMINI_GUIDE.md) — **полное руководство для ESP32-S3 SuperMini**: распиновка, детальная методика прошивки (`BOOT+RST`, настройки Arduino IDE), схемы подключения и поиск неисправностей.
- [`esp32_kkl_wifi_bridge/esp32_kkl_wifi_bridge.ino`](./esp32_kkl_wifi_bridge/esp32_kkl_wifi_bridge.ino) — прошивка для ESP32-S3 SuperMini (встроенный USB Host OTG, поддержка **FTDI FT232**, **CH340** и **CP2102**, микросекундный 5-бод старт `200.0 мс/бит`, Wi-Fi точка доступа `192.168.4.1:3333`).
- [`schematic.svg`](./schematic.svg) — векторная схема подключения ESP32-S3 SuperMini (порт USB-C OTG, инжекция +5В VBUS, DC-DC `12В→5В`, OBD-II и Android/магнитола 7").
- [`WIRING_AND_ASSEMBLY.md`](./WIRING_AND_ASSEMBLY.md) — краткая памятка по вариантам сборки.

---

## Быстрый старт для ESP32-S3 SuperMini

1. **Прошивка в Arduino IDE 2.x**:
   - Установите пакет плат **esp32** от Espressif Systems (`2.0.14+` или `3.x`).
   - Откройте `esp32/esp32_kkl_wifi_bridge/esp32_kkl_wifi_bridge.ino`.
   - Зажмите **`BOOT`**, нажмите и отпустите **`RST`**, отпустите **`BOOT`** — плата появится как COM-порт.
   - Настройки **Tools (Инструменты)**:
     - **Board**: `ESP32S3 Dev Module`
     - **USB Mode**: `Hardware CDC and JTAG`
     - **USB CDC On Boot**: **`Disabled`** *(обязательно!)*
     - **Flash Size**: **`4MB (32Mb)`**
     - **Flash Mode**: `QIO 80MHz` (или `DIO 80MHz`)
     - **PSRAM**: **`Disabled`**
   - Нажмите **Upload**, после загрузки нажмите **`RST`** на плате.
   - *Либо скачайте готовые `.bin` из GitHub Actions* (артефакт `esp32-s3-supermini-kkl-bin`: `*.merged.bin` по адресу `0x0` или раздельные `bootloader`/`partitions`/`ino.bin`).

2. **Подключение USB KKL кабеля**:
   - На ESP32-S3 SuperMini контакты `GPIO19`/`GPIO20` выведены **только в порт USB-C**, а диод защиты не пропускает питание `+5В` с пина `5V` обратно в гнездо USB-C.
   - Поэтому подключайте KKL кабель либо через **USB-C OTG Y-кабель с доп. питанием +5В** (без пайки), либо через короткий OTG-переходник с подачей `+5.0В` от DC-DC (`12В → 5В`) одновременно на пин `5V` платы и на контакт `+5V (VBUS)` кабеля KKL.

3. **Подключение в Vento Diagnostic**:
   - Подключитесь к Wi-Fi сети **`VENTO-KKL-WIFI`** (пароль: **`ventokkl`**).
   - В приложении нажмите на иконку **шестерёнки (⚙)** вверху справа → выберите **`WI-FI (ESP32)`** (`192.168.4.1 : 3333`) → **`СОХРАНИТЬ`**.
   - Выберите блок **`ДВИГАТЕЛЬ (01)`** или **`ИММОБИЛАЙЗЕР (25)`** и нажмите **`ПОДКЛЮЧИТЬ ЭБУ`**.

Подробная инструкция и все схемы приведены в [`ESP32_S3_SUPERMINI_GUIDE.md`](./ESP32_S3_SUPERMINI_GUIDE.md).
