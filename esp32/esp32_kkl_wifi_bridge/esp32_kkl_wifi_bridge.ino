/*
 * VAG KWP1281 Wi-Fi <-> USB KKL Bridge для ESP32-S3 SuperMini (Native USB Host OTG)
 * Совместим с Android-приложением "Vento Diagnostic" (VW Vento 1995 1.8 ADZ / Mono-Motronic 1.2.3 + Immo)
 *
 * Особенности платы ESP32-S3 SuperMini:
 *   1. На плате ТОЛЬКО ОДИН разъём USB-C, подключённый напрямую к GPIO19 (D-) и GPIO20 (D+).
 *      Пины GPIO19/GPIO20 НЕ выведены на боковые гребёнки платы!
 *   2. Подключайте USB KKL кабель к порту USB-C платы через:
 *      - USB-C OTG Y-кабель с дополнительным питанием +5В (без пайки), ЛИБО
 *      - USB-C OTG переходник с подачей +5В от DC-DC (12В -> 5.0В) на VBUS кабеля и на пин 5V платы.
 *      (Защитный диод на SuperMini не пускает ток с пина 5V обратно наружу на гнездо USB-C!)
 *   3. Для ПОВТОРНОЙ прошивки зажмите кнопку BOOT, нажмите и отпустите RST, затем отпустите BOOT
 *      (после старта USB Host порт USB-C переходит в режим хоста и COM-порт в ОС скрывается).
 *   4. Отладочная консоль Serial выводится на пины UART0: TX = GPIO43, RX = GPIO44 (115200 бод).
 *
 * Обязательные настройки в Arduino IDE (Tools / Инструменты) для ESP32-S3 SuperMini:
 *   - Board:             "ESP32S3 Dev Module"
 *   - USB Mode:          "Hardware CDC and JTAG"
 *   - USB CDC On Boot:   "Disabled"  <-- КРИТИЧНО! Иначе USB Host не запустится
 *   - Flash Size:        "4MB (32Mb)"
 *   - Flash Mode:        "QIO 80MHz" (если не запускается на вашем экземпляре — выберите "DIO 80MHz")
 *   - PSRAM:             "Disabled"  (защита от циклической перезагрузки на разных ревизиях SuperMini)
 *   - Partition Scheme:  "Default 4MB with spiffs"
 *
 * Подключение со смартфона / 7" Android автомагнитолы:
 *   Wi-Fi сеть (Точка доступа ESP32): SSID = "VENTO-KKL-WIFI", Пароль = "ventokkl"
 *   В приложении (шестерёнка вверху справа -> WI-FI ESP32): IP = 192.168.4.1, Порт = 3333
 */

#include <WiFi.h>
#include <esp_timer.h>
#include "usb/usb_host.h"

// ================= НАСТРОЙКИ WI-FI =================
static const char* AP_SSID = "VENTO-KKL-WIFI";
static const char* AP_PASS = "ventokkl";
static const uint16_t TCP_PORT = 3333;

// При необходимости подключения к внешнему роутеру укажите данные ниже:
static const bool USE_STA_WIFI = false;
static const char* STA_SSID = "YOUR_ROUTER_SSID";
static const char* STA_PASS = "YOUR_ROUTER_PASS";

// ================= БИНАРНЫЙ ПРОТОКОЛ =================
#define PROTO_MAGIC        0xAA
#define CMD_5BAUD_INIT     0x01
#define CMD_TX_DATA        0x02
#define CMD_CLEAR_BUF      0x03
#define CMD_PING_INFO      0x04
#define CMD_KWP_CONNECT    0x05
#define CMD_KWP_RECV_BLOCK 0x06
#define CMD_KWP_SEND_BLOCK 0x07
#define CMD_KWP_CONNECT_ID 0x08
#define CMD_KWP_XFER       0x09

#define RSP_5BAUD_DONE     0x81
#define RSP_RX_DATA        0x82
#define RSP_INFO           0x84
#define RSP_KWP_CONNECT    0x85
#define RSP_KWP_BLOCK      0x86
#define RSP_KWP_SEND_DONE  0x87
#define RSP_KWP_CONNECT_ID 0x88
#define RSP_KWP_XFER       0x89

enum KklChipType {
  CHIP_NONE = 0,
  CHIP_FTDI = 1,   // VID 0x0403
  CHIP_CH340 = 2,  // VID 0x1A86
  CHIP_CP210X = 3  // VID 0x10C4
};

// ================= ГЛОБАЛЬНЫЕ ОБЪЕКТЫ =================
WiFiServer tcpServer(TCP_PORT);
WiFiClient tcpClient;

static usb_host_client_handle_t usbClientHandle = nullptr;
static usb_device_handle_t usbDevHandle = nullptr;
static volatile bool hasNewUsbDev = false;
static volatile uint8_t pendingNewDevAddr = 0;
static volatile bool usbNeedClose = false;
static volatile bool usbDeviceReady = false;

static KklChipType chipType = CHIP_NONE;
static uint16_t usbVid = 0;
static uint16_t usbPid = 0;
static uint8_t claimedIface = 0;
static uint8_t epInAddr = 0;
static uint16_t epInMps = 64;
static uint8_t epOutAddr = 0;

static usb_transfer_t* ctrlTransfer = nullptr;
static usb_transfer_t* rxTransfer = nullptr;
static usb_transfer_t* txTransfer = nullptr;
static SemaphoreHandle_t ctrlSem = nullptr;
static SemaphoreHandle_t txSem = nullptr;
static volatile bool ctrlOk = false;

// Кольцевой буфер приёма UART от KKL кабеля
#define RX_RING_SIZE 2048
static uint8_t rxRing[RX_RING_SIZE];
static volatile uint16_t rxHead = 0;
static volatile uint16_t rxTail = 0;
static portMUX_TYPE rxMux = portMUX_INITIALIZER_UNLOCKED;
static int pushedBackByte = -1;
static volatile bool kwpBlockSessionActive = false;
static uint32_t lastRxBlockEndMs = 0;

static void pushRxBytes(const uint8_t* data, size_t len) {
  if (len == 0) return;
  portENTER_CRITICAL(&rxMux);
  for (size_t i = 0; i < len; i++) {
    uint16_t next = (rxHead + 1) % RX_RING_SIZE;
    if (next != rxTail) {
      rxRing[rxHead] = data[i];
      rxHead = next;
    }
  }
  portEXIT_CRITICAL(&rxMux);
}

static size_t popRxBytes(uint8_t* out, size_t maxLen) {
  size_t count = 0;
  if (pushedBackByte >= 0 && count < maxLen) {
    out[count++] = (uint8_t)pushedBackByte;
    pushedBackByte = -1;
  }
  portENTER_CRITICAL(&rxMux);
  while (rxTail != rxHead && count < maxLen) {
    out[count++] = rxRing[rxTail];
    rxTail = (rxTail + 1) % RX_RING_SIZE;
  }
  portEXIT_CRITICAL(&rxMux);
  return count;
}

static void clearRxRing() {
  pushedBackByte = -1;
  portENTER_CRITICAL(&rxMux);
  rxHead = 0;
  rxTail = 0;
  portEXIT_CRITICAL(&rxMux);
}

// ================= USB CALLBACKS =================
static void onCtrlComplete(usb_transfer_t* transfer) {
  ctrlOk = (transfer->status == USB_TRANSFER_STATUS_COMPLETED);
  if (ctrlSem) xSemaphoreGive(ctrlSem);
}

static void onTxComplete(usb_transfer_t* transfer) {
  if (txSem) xSemaphoreGive(txSem);
}

static void onRxComplete(usb_transfer_t* transfer) {
  if (transfer->status == USB_TRANSFER_STATUS_COMPLETED && transfer->actual_num_bytes > 0) {
    if (chipType == CHIP_FTDI) {
      // FTDI добавляет 2 статусных байта модема в начало каждого Bulk IN пакета
      if (transfer->actual_num_bytes > 2) {
        pushRxBytes(transfer->data_buffer + 2, transfer->actual_num_bytes - 2);
      }
    } else {
      pushRxBytes(transfer->data_buffer, transfer->actual_num_bytes);
    }
  }
  if (usbDeviceReady && usbDevHandle != nullptr && transfer->status != USB_TRANSFER_STATUS_CANCELED) {
    esp_err_t err = usb_host_transfer_submit(transfer);
    if (err != ESP_OK) {
      // Будет перезапущено при следующем переподключении USB
    }
  }
}

static void usbClientEventCallback(const usb_host_client_event_msg_t* event_msg, void* arg) {
  if (event_msg->event == USB_HOST_CLIENT_EVENT_NEW_DEV) {
    pendingNewDevAddr = event_msg->new_dev.address;
    hasNewUsbDev = true;
  } else if (event_msg->event == USB_HOST_CLIENT_EVENT_DEV_GONE) {
    usbDeviceReady = false;
    usbNeedClose = true;
  }
}

// ================= УПРАВЛЕНИЕ ЧИПАМИ USB-KKL =================
static bool sendControlTransfer(
    uint8_t bmRequestType,
    uint8_t bRequest,
    uint16_t wValue,
    uint16_t wIndex,
    const uint8_t* data = nullptr,
    uint16_t wLength = 0) {
  if (!usbDevHandle || !ctrlTransfer || !ctrlSem) return false;
  if (sizeof(usb_setup_packet_t) + wLength > 64) return false;

  xSemaphoreTake(ctrlSem, 0);

  usb_setup_packet_t* setup = (usb_setup_packet_t*)ctrlTransfer->data_buffer;
  setup->bmRequestType = bmRequestType;
  setup->bRequest = bRequest;
  setup->wValue = wValue;
  setup->wIndex = wIndex;
  setup->wLength = wLength;

  if (data != nullptr && wLength > 0) {
    memcpy(ctrlTransfer->data_buffer + sizeof(usb_setup_packet_t), data, wLength);
  }

  ctrlTransfer->device_handle = usbDevHandle;
  ctrlTransfer->bEndpointAddress = 0;
  ctrlTransfer->num_bytes = sizeof(usb_setup_packet_t) + wLength;
  ctrlTransfer->callback = onCtrlComplete;
  ctrlTransfer->context = nullptr;
  ctrlOk = false;

  if (usb_host_transfer_submit_control(usbClientHandle, ctrlTransfer) != ESP_OK) {
    return false;
  }
  if (xSemaphoreTake(ctrlSem, pdMS_TO_TICKS(300)) != pdTRUE) {
    return false;
  }
  return ctrlOk;
}

static bool recvControlTransfer(
    uint8_t bmRequestType,
    uint8_t bRequest,
    uint16_t wValue,
    uint16_t wIndex,
    uint8_t* outData,
    uint16_t wLength) {
  if (!usbDevHandle || !ctrlTransfer || !ctrlSem || !outData || wLength == 0) return false;
  if (sizeof(usb_setup_packet_t) + wLength > 64) return false;

  xSemaphoreTake(ctrlSem, 0);

  usb_setup_packet_t* setup = (usb_setup_packet_t*)ctrlTransfer->data_buffer;
  setup->bmRequestType = bmRequestType;
  setup->bRequest = bRequest;
  setup->wValue = wValue;
  setup->wIndex = wIndex;
  setup->wLength = wLength;

  ctrlTransfer->device_handle = usbDevHandle;
  ctrlTransfer->bEndpointAddress = 0;
  ctrlTransfer->num_bytes = sizeof(usb_setup_packet_t) + wLength;
  ctrlTransfer->callback = onCtrlComplete;
  ctrlTransfer->context = nullptr;
  ctrlOk = false;

  if (usb_host_transfer_submit_control(usbClientHandle, ctrlTransfer) != ESP_OK) {
    return false;
  }
  if (xSemaphoreTake(ctrlSem, pdMS_TO_TICKS(300)) != pdTRUE) {
    return false;
  }
  if (ctrlOk && ctrlTransfer->actual_num_bytes >= sizeof(usb_setup_packet_t) + wLength) {
    memcpy(outData, ctrlTransfer->data_buffer + sizeof(usb_setup_packet_t), wLength);
    return true;
  }
  return false;
}

static bool kklSetBaud(uint16_t baud) {
  if (chipType == CHIP_FTDI) {
    uint16_t wValue = (baud == 10400) ? 0x4120 : 0x4138;
    return sendControlTransfer(0x40, 0x03, wValue, 0x0000);
  } else if (chipType == CHIP_CH340) {
    uint16_t wIndex = (baud == 10400) ? 0xB802 : 0xB202;
    bool ok1 = sendControlTransfer(0x40, 0x9A, 0x1312, wIndex);
    bool ok2 = sendControlTransfer(0x40, 0x9A, 0x0F2C, 0x0008);
    return ok1 && ok2;
  } else if (chipType == CHIP_CP210X) {
    uint32_t b = baud;
    return sendControlTransfer(0x41, 0x1E, 0x0000, 0x0000, (const uint8_t*)&b, 4);
  }
  return false;
}

static bool kklSetBreak(bool breakOn) {
  if (chipType == CHIP_FTDI) {
    uint16_t wValue = breakOn ? 0x4008 : 0x0008;
    return sendControlTransfer(0x40, 0x04, wValue, 0x0001);
  } else if (chipType == CHIP_CH340) {
    // По спецификации Linux ch341.c: старший байт 0x18 = LCR (bit 6 ENABLE_TX),
    // младший байт 0x05 = BREAK (bit 0 = 1 норма, 0 = Break LOW)
    uint8_t breakReg[2] = { 0x01, 0xC3 };
    recvControlTransfer(0xC0, 0x95, 0x1805, 0x0000, breakReg, 2);
    if (breakOn) {
      breakReg[0] &= (uint8_t)~0x01;
      breakReg[1] &= (uint8_t)~0x40;
    } else {
      breakReg[0] |= 0x01;
      breakReg[1] |= 0x40;
    }
    uint16_t wIndex = ((uint16_t)breakReg[1] << 8) | breakReg[0];
    return sendControlTransfer(0x40, 0x9A, 0x1805, wIndex);
  } else if (chipType == CHIP_CP210X) {
    return sendControlTransfer(0x41, 0x05, breakOn ? 1 : 0, 0x0000);
  }
  return false;
}

static bool kklInitUart(uint16_t baud) {
  if (chipType == CHIP_FTDI) {
    sendControlTransfer(0x40, 0x00, 0x0000, 0x0001); // Reset
    kklSetBaud(baud);
    sendControlTransfer(0x40, 0x04, 0x0008, 0x0001); // 8N1, Break OFF
    sendControlTransfer(0x40, 0x01, 0x0303, 0x0001); // DTR=1, RTS=1
    sendControlTransfer(0x40, 0x09, 0x0001, 0x0001); // Latency Timer = 1 мс
    return true;
  } else if (chipType == CHIP_CH340) {
    sendControlTransfer(0x40, 0xA1, 0x0000, 0x0000);
    sendControlTransfer(0x40, 0x9A, 0x2518, 0x00C3); // 8N1 RX+TX enabled
    kklSetBaud(baud);
    sendControlTransfer(0x40, 0xA4, (uint16_t)~((1 << 5) | (1 << 6)), 0x0000); // DTR+RTS active
    kklSetBreak(false);
    return true;
  } else if (chipType == CHIP_CP210X) {
    sendControlTransfer(0x41, 0x00, 0x0001, 0x0000); // UART Enable
    kklSetBaud(baud);
    sendControlTransfer(0x41, 0x03, 0x0800, 0x0000); // 8N1
    sendControlTransfer(0x41, 0x07, 0x0303, 0x0000); // DTR=1, RTS=1
    kklSetBreak(false);
    return true;
  }
  return false;
}

static void kklPurgeBuffers() {
  clearRxRing();
  if (chipType == CHIP_FTDI) {
    sendControlTransfer(0x40, 0x00, 0x0001, 0x0001); // Purge RX
    sendControlTransfer(0x40, 0x00, 0x0002, 0x0001); // Purge TX
  } else if (chipType == CHIP_CP210X) {
    sendControlTransfer(0x41, 0x12, 0x000F, 0x0000); // Purge TX/RX FIFOs
  }
}

static bool kklWriteBytes(const uint8_t* data, size_t len) {
  if (!usbDeviceReady || !usbDevHandle || !txTransfer || !txSem || len == 0 || len > 250) {
    return false;
  }
  if (xSemaphoreTake(txSem, pdMS_TO_TICKS(200)) != pdTRUE) {
    return false;
  }
  memcpy(txTransfer->data_buffer, data, len);
  txTransfer->device_handle = usbDevHandle;
  txTransfer->bEndpointAddress = epOutAddr;
  txTransfer->num_bytes = len;
  txTransfer->callback = onTxComplete;
  txTransfer->context = nullptr;

  esp_err_t err = usb_host_transfer_submit(txTransfer);
  if (err != ESP_OK) {
    xSemaphoreGive(txSem);
    return false;
  }
  return true;
}

// Высокоточная 5-бодовая инициализация (200.0 мс на бит по аппаратному esp_timer)
static bool execute5BaudInit(uint8_t address, uint16_t targetBaud) {
  if (!usbDeviceReady) return false;

  kklInitUart(targetBaud);
  kklSetBreak(false); // Idle HIGH (12В на K-Line)
  delay(250);
  if (!usbDeviceReady) return false;

  const int64_t BIT_US = 200000LL; // 200.0 мс
  int64_t tStart = esp_timer_get_time();

  auto waitDeadline = [&](int stepIndex) -> bool {
    int64_t deadline = tStart + (stepIndex * BIT_US);
    while (esp_timer_get_time() < deadline) {
      if (!usbDeviceReady) return false;
      int64_t remMs = (deadline - esp_timer_get_time()) / 1000LL;
      if (remMs > 8) {
        delay((uint32_t)(remMs - 4));
      }
    }
    return usbDeviceReady;
  };

  // 1. Старт-бит: LOW (Break ON)
  kklSetBreak(true);
  if (!waitDeadline(1)) return false;

  // 2..8. 7 бит адреса (LSB first, 7O1)
  uint8_t parity = 0;
  for (int i = 0; i < 7; i++) {
    uint8_t bit = (address >> i) & 0x01;
    parity ^= bit;
    kklSetBreak(bit == 0);
    if (!waitDeadline(2 + i)) return false;
  }

  // 9. Бит нечётности (Odd parity)
  uint8_t parityBit = (parity != 0) ? 0 : 1;
  kklSetBreak(parityBit == 0);
  if (!waitDeadline(9)) return false;

  // 10. Стоп-бит: HIGH (Break OFF)
  kklSetBreak(false);
  if (!waitDeadline(10)) return false;

  // 11. Сразу после окончания стоп-бита сбрасываем эхо/мусор от Break ДО ответа 0x55 от ЭБУ!
  // НЕ вызываем полный SIO_RESET/0xA1 здесь, чтобы не потерять синхробайт 0x55 на W1 (~25-60 мс).
  if (!usbDeviceReady) return false;
  kklSetBreak(false);
  kklPurgeBuffers();
  delay(5);
  return usbDeviceReady;
}

// ================= ОТКРЫТИЕ / ЗАКРЫТИЕ USB УСТРОЙСТВА =================
static void closeCurrentUsbDevice() {
  usbDeviceReady = false;
  chipType = CHIP_NONE;
  usbVid = 0;
  usbPid = 0;
  if (usbDevHandle != nullptr) {
    if (epInAddr != 0) {
      usb_host_endpoint_halt(usbDevHandle, epInAddr);
      usb_host_endpoint_flush(usbDevHandle, epInAddr);
    }
    if (epOutAddr != 0) {
      usb_host_endpoint_halt(usbDevHandle, epOutAddr);
      usb_host_endpoint_flush(usbDevHandle, epOutAddr);
    }
    usb_host_interface_release(usbClientHandle, usbDevHandle, claimedIface);
    usb_host_device_close(usbClientHandle, usbDevHandle);
    usbDevHandle = nullptr;
  }
  epInAddr = 0;
  epOutAddr = 0;
  if (rxTransfer) {
    usb_host_transfer_free(rxTransfer);
    rxTransfer = nullptr;
  }
  if (txSem) {
    xSemaphoreGive(txSem);
  }
}

static void openNewUsbDevice(uint8_t devAddr) {
  closeCurrentUsbDevice();

  if (usb_host_device_open(usbClientHandle, devAddr, &usbDevHandle) != ESP_OK) {
    return;
  }

  const usb_device_desc_t* devDesc = nullptr;
  if (usb_host_get_device_descriptor(usbDevHandle, &devDesc) != ESP_OK || devDesc == nullptr) {
    closeCurrentUsbDevice();
    return;
  }

  usbVid = devDesc->idVendor;
  usbPid = devDesc->idProduct;

  if (usbVid == 0x0403) chipType = CHIP_FTDI;
  else if (usbVid == 0x1A86) chipType = CHIP_CH340;
  else if (usbVid == 0x10C4) chipType = CHIP_CP210X;
  else {
    Serial.printf("Неподдерживаемое USB устройство: VID=0x%04X PID=0x%04X\n", usbVid, usbPid);
    closeCurrentUsbDevice();
    return;
  }

  const usb_config_desc_t* configDesc = nullptr;
  if (usb_host_get_active_config_descriptor(usbDevHandle, &configDesc) != ESP_OK || configDesc == nullptr) {
    closeCurrentUsbDevice();
    return;
  }

  epInAddr = 0;
  epOutAddr = 0;
  epInMps = 64;
  claimedIface = 0;
  uint8_t curIface = 0;

  uint16_t offset = 0;
  const uint8_t* raw = (const uint8_t*)configDesc;
  while (offset < configDesc->wTotalLength) {
    uint8_t bLen = raw[offset];
    uint8_t bType = raw[offset + 1];
    if (bLen == 0) break;

    if (bType == USB_B_DESCRIPTOR_TYPE_INTERFACE) {
      const usb_intf_desc_t* intf = (const usb_intf_desc_t*)(raw + offset);
      curIface = intf->bInterfaceNumber;
    } else if (bType == USB_B_DESCRIPTOR_TYPE_ENDPOINT) {
      const usb_ep_desc_t* ep = (const usb_ep_desc_t*)(raw + offset);
      if ((ep->bmAttributes & 0x03) == 0x02) {
        if ((ep->bEndpointAddress & 0x80) != 0 && epInAddr == 0) {
          epInAddr = ep->bEndpointAddress;
          epInMps = ep->wMaxPacketSize;
          claimedIface = curIface;
        } else if ((ep->bEndpointAddress & 0x80) == 0 && epOutAddr == 0) {
          epOutAddr = ep->bEndpointAddress;
        }
      }
    }
    offset += bLen;
  }

  if (epInAddr == 0 || epOutAddr == 0) {
    closeCurrentUsbDevice();
    return;
  }

  if (usb_host_interface_claim(usbClientHandle, usbDevHandle, claimedIface, 0) != ESP_OK) {
    closeCurrentUsbDevice();
    return;
  }

  kklInitUart(9600);
  kklPurgeBuffers();
  usbDeviceReady = true;

  if (usb_host_transfer_alloc(epInMps, 0, &rxTransfer) == ESP_OK) {
    rxTransfer->device_handle = usbDevHandle;
    rxTransfer->bEndpointAddress = epInAddr;
    rxTransfer->num_bytes = epInMps;
    rxTransfer->callback = onRxComplete;
    rxTransfer->context = nullptr;
    usb_host_transfer_submit(rxTransfer);
  }

  Serial.printf("USB KKL подключён! VID=0x%04X PID=0x%04X (chip=%d)\n", usbVid, usbPid, (int)chipType);
}

// ================= ЗАДАЧИ FREERTOS ДЛЯ USB HOST =================
static void usbHostLibTask(void* arg) {
  while (true) {
    uint32_t eventFlags = 0;
    usb_host_lib_handle_events(portMAX_DELAY, &eventFlags);
  }
}

static void usbClientTask(void* arg) {
  usb_host_client_config_t clientCfg = {
    .is_synchronous = false,
    .max_num_event_msg = 5,
    .async = {
      .client_event_callback = usbClientEventCallback,
      .callback_arg = nullptr
    }
  };
  ESP_ERROR_CHECK(usb_host_client_register(&clientCfg, &usbClientHandle));

  while (true) {
    usb_host_client_handle_events(usbClientHandle, pdMS_TO_TICKS(10));
    if (hasNewUsbDev) {
      hasNewUsbDev = false;
      openNewUsbDevice(pendingNewDevAddr);
    }
    if (usbNeedClose) {
      usbNeedClose = false;
      closeCurrentUsbDevice();
      Serial.println("USB KKL отключён.");
    }
  }
}

// ================= ОТПРАВКА КАДРОВ ПО TCP =================
static void sendTcpInfoResponse() {
  if (!tcpClient || !tcpClient.connected()) return;
  uint8_t rsp[7] = {
    PROTO_MAGIC,
    RSP_INFO,
    (uint8_t)(usbDeviceReady ? 1 : 0),
    (uint8_t)((usbVid >> 8) & 0xFF),
    (uint8_t)(usbVid & 0xFF),
    (uint8_t)((usbPid >> 8) & 0xFF),
    (uint8_t)(usbPid & 0xFF)
  };
  tcpClient.write(rsp, sizeof(rsp));
  tcpClient.flush();
}

static void sendTcp5BaudResponse(bool ok, uint8_t errCode) {
  if (!tcpClient || !tcpClient.connected()) return;
  uint8_t rsp[4] = {
    PROTO_MAGIC,
    RSP_5BAUD_DONE,
    (uint8_t)(ok ? 1 : 0),
    errCode
  };
  tcpClient.write(rsp, sizeof(rsp));
  tcpClient.flush();
}

static int nextRxByteBlocking(uint32_t timeoutMs) {
  if (pushedBackByte >= 0) {
    int b = pushedBackByte;
    pushedBackByte = -1;
    return b;
  }
  uint32_t start = millis();
  while (true) {
    uint8_t b = 0;
    if (popRxBytes(&b, 1) == 1) {
      return (int)b;
    }
    if (!usbDeviceReady || !tcpClient || !tcpClient.connected()) {
      return -1;
    }
    if (millis() - start >= timeoutMs) {
      return -1;
    }
    delay(1);
  }
}

static bool eatTxEcho(uint8_t sentByte, uint32_t timeoutMs) {
  uint32_t start = millis();
  while (true) {
    int32_t rem = (int32_t)timeoutMs - (int32_t)(millis() - start);
    if (rem <= 0) return false;
    int rx = nextRxByteBlocking((uint32_t)rem);
    if (rx < 0) return false;
    if (rx == (int)sentByte) {
      return true;
    }
    // На адаптере без локального эхо уже пришёл байт от ЭБУ — не теряем его
    if (pushedBackByte < 0) {
      pushedBackByte = rx;
    }
    return false;
  }
}

static void sendKwpAckByte(uint8_t rxByte) {
  uint8_t comp = (uint8_t)(rxByte ^ 0xFF);
  delay(2);
  if (kklWriteBytes(&comp, 1)) {
    eatTxEcho(comp, 60);
  }
}

static void handleKwpConnect(uint8_t addr, uint16_t baud) {
  kwpBlockSessionActive = true;
  if (!usbDeviceReady) {
    uint8_t rsp[7] = { PROTO_MAGIC, RSP_KWP_CONNECT, 0, 1, 0, 0, 0 };
    tcpClient.write(rsp, sizeof(rsp));
    tcpClient.flush();
    return;
  }

  if (!execute5BaudInit(addr, baud)) {
    uint8_t rsp[7] = { PROTO_MAGIC, RSP_KWP_CONNECT, 0, 2, 0, 0, 0 };
    tcpClient.write(rsp, sizeof(rsp));
    tcpClient.flush();
    return;
  }

  uint8_t unexp[12];
  uint8_t unexpCount = 0;
  bool syncFound = false;
  uint32_t syncStart = millis();

  while (millis() - syncStart < 3200) {
    int32_t rem = 3200 - (int32_t)(millis() - syncStart);
    if (rem <= 0) break;
    int b = nextRxByteBlocking((uint32_t)(rem < 200 ? rem : 200));
    if (b == 0x55) {
      syncFound = true;
      break;
    } else if (b >= 0 && unexpCount < sizeof(unexp)) {
      unexp[unexpCount++] = (uint8_t)b;
    }
  }

  if (!syncFound) {
    uint8_t rsp[7 + 12];
    rsp[0] = PROTO_MAGIC;
    rsp[1] = RSP_KWP_CONNECT;
    rsp[2] = 0; // fail
    rsp[3] = 3; // no 0x55 sync
    rsp[4] = 0;
    rsp[5] = 0;
    rsp[6] = unexpCount;
    if (unexpCount > 0) memcpy(&rsp[7], unexp, unexpCount);
    tcpClient.write(rsp, 7 + unexpCount);
    tcpClient.flush();
    return;
  }

  int kb1 = nextRxByteBlocking(1000);
  if (kb1 < 0) {
    uint8_t rsp[7] = { PROTO_MAGIC, RSP_KWP_CONNECT, 0, 4, 0, 0, 0 };
    tcpClient.write(rsp, sizeof(rsp));
    tcpClient.flush();
    return;
  }

  int kb2 = nextRxByteBlocking(1000);
  if (kb2 < 0) {
    uint8_t rsp[7] = { PROTO_MAGIC, RSP_KWP_CONNECT, 0, 5, (uint8_t)kb1, 0, 0 };
    tcpClient.write(rsp, sizeof(rsp));
    tcpClient.flush();
    return;
  }

  // Строго выдерживаем W4 (25..50 мс) на самой ESP32 без Wi-Fi задержек!
  delay(30);
  uint8_t compKb2 = (uint8_t)(kb2 ^ 0xFF);
  bool wrote = kklWriteBytes(&compKb2, 1);
  bool gotEcho = wrote ? eatTxEcho(compKb2, 80) : false;

  uint8_t rsp[7] = {
    PROTO_MAGIC,
    RSP_KWP_CONNECT,
    1,
    (uint8_t)(gotEcho ? 1 : 0),
    (uint8_t)kb1,
    (uint8_t)kb2,
    0
  };
  tcpClient.write(rsp, sizeof(rsp));
  tcpClient.flush();
}

static uint8_t executeKwpSendBlockOnBus(
    const uint8_t* packet,
    uint8_t totalLen,
    uint32_t w3WaitMs,
    uint8_t* outSentByte,
    uint8_t* outGotEcho,
    uint8_t* outRxCapture,
    uint8_t* outRxCaptureLen) {
  *outSentByte = 0;
  *outGotEcho = 0;
  *outRxCaptureLen = 0;

  if (!usbDeviceReady || totalLen < 3 || totalLen > 64) {
    return 1;
  }

  if (w3WaitMs > 0) delay(w3WaitMs);

  for (uint8_t idx = 0; idx < totalLen; idx++) {
    uint8_t b = packet[idx];
    uint8_t expectedComp = (uint8_t)(b ^ 0xFF);
    bool byteAcked = false;
    uint8_t lastEcho = 0;
    uint8_t cap[8];
    uint8_t capLen = 0;

    for (int attempt = 0; attempt < 4; attempt++) {
      if (!kklWriteBytes(&b, 1)) break;

      uint32_t start = millis();
      bool gotEcho = false;
      capLen = 0;
      while ((millis() - start) < 280) {
        int32_t rem = 280 - (int32_t)(millis() - start);
        if (rem <= 0) break;
        int rx = nextRxByteBlocking((uint32_t)rem);
        if (rx < 0) break;
        if (!gotEcho && rx == (int)b) {
          gotEcho = true;
          continue;
        }
        if (rx == (int)expectedComp) {
          byteAcked = true;
          break;
        }
        if (capLen < sizeof(cap)) {
          cap[capLen++] = (uint8_t)rx;
        }
      }
      lastEcho = gotEcho ? 1 : 0;
      if (byteAcked) {
        delay(2);
        break;
      }
      delay(4);
    }

    if (!byteAcked) {
      *outSentByte = b;
      *outGotEcho = lastEcho;
      *outRxCaptureLen = capLen;
      if (capLen > 0) memcpy(outRxCapture, cap, capLen);
      return (uint8_t)(idx + 10);
    }
  }

  uint8_t endB = 0x03;
  if (kklWriteBytes(&endB, 1)) {
    eatTxEcho(0x03, 60);
  }
  delay(5);
  return 0;
}

static uint8_t recvSingleBlockOnBus(
    uint16_t timeoutMs,
    uint8_t* outPayload,
    uint8_t* outLen,
    uint8_t* outExtra,
    uint8_t* outExtraLen) {
  *outLen = 0;
  *outExtraLen = 0;

  int len = nextRxByteBlocking(timeoutMs);
  if (len < 0) {
    return 2; // timeout waiting block start
  }

  if (len < 3 || len > 60) {
    outExtra[0] = (uint8_t)len;
    uint8_t cnt = 1;
    uint32_t drainStart = millis();
    while (cnt < 12 && (millis() - drainStart) < 80) {
      int extra = nextRxByteBlocking(25);
      if (extra < 0) break;
      outExtra[cnt++] = (uint8_t)extra;
    }
    *outExtraLen = cnt;
    return 3; // unexpected length / sync error
  }

  sendKwpAckByte((uint8_t)len);

  int counter = nextRxByteBlocking(500);
  if (counter < 0) {
    return 4;
  }
  sendKwpAckByte((uint8_t)counter);

  int title = nextRxByteBlocking(500);
  if (title < 0) {
    return 4;
  }
  sendKwpAckByte((uint8_t)title);

  int dataLen = len - 3;
  outPayload[0] = (uint8_t)len;
  outPayload[1] = (uint8_t)counter;
  outPayload[2] = (uint8_t)title;

  for (int i = 0; i < dataLen; i++) {
    int d = nextRxByteBlocking(500);
    if (d < 0) {
      *outLen = (uint8_t)(3 + i);
      return 4;
    }
    outPayload[3 + i] = (uint8_t)d;
    sendKwpAckByte((uint8_t)d);
  }
  *outLen = (uint8_t)len;

  // Конец блока 0x03 (без ACK по стандарту KWP1281)
  int endByte = nextRxByteBlocking(450);
  if (endByte < 0) {
    return 4;
  }
  lastRxBlockEndMs = millis();
  if (endByte != 0x03) {
    outExtra[0] = (uint8_t)endByte;
    *outExtraLen = 1;
    return 6; // unexpected end marker
  }

  return 0;
}

static void handleKwpRecvBlock(uint16_t timeoutMs, uint8_t flags) {
  kwpBlockSessionActive = true;
  uint8_t payload[64];
  uint8_t len = 0;
  uint8_t extra[16];
  uint8_t extraLen = 0;
  uint8_t rxErr = recvSingleBlockOnBus(timeoutMs, payload, &len, extra, &extraLen);

  if (rxErr == 2 || rxErr == 4) {
    uint8_t rsp[4] = { PROTO_MAGIC, RSP_KWP_BLOCK, rxErr, 0 };
    tcpClient.write(rsp, sizeof(rsp));
    tcpClient.flush();
    return;
  }
  if (rxErr == 3) {
    uint8_t rsp[4 + 16];
    rsp[0] = PROTO_MAGIC;
    rsp[1] = RSP_KWP_BLOCK;
    rsp[2] = 3;
    rsp[3] = extraLen;
    if (extraLen > 0) memcpy(&rsp[4], extra, extraLen);
    tcpClient.write(rsp, 4 + extraLen);
    tcpClient.flush();
    return;
  }
  if (rxErr == 6) {
    // status=5/6: блок прочитан, но вместо 0x03 пришёл другой байт
    uint8_t totalP = (uint8_t)(1 + len + 4 + extraLen);
    uint8_t hdr[4] = { PROTO_MAGIC, RSP_KWP_BLOCK, 5, totalP };
    uint8_t meta[1] = { len };
    uint8_t errMeta[4] = { 6, (extraLen > 0 ? extra[0] : (uint8_t)0), 0, extraLen };
    tcpClient.write(hdr, 4);
    tcpClient.write(meta, 1);
    tcpClient.write(payload, (size_t)len);
    tcpClient.write(errMeta, 4);
    if (extraLen > 0) tcpClient.write(extra, extraLen);
    tcpClient.flush();
    return;
  }

  uint8_t counter = payload[1];
  uint8_t title = payload[2];

  // Если запрошен быстрый ответ ACK (0x09) и это не завершающий блок 0x09 —
  // отправляем [0x03, counter+1, 0x09] через 8 мс локально на ESP32 без Wi-Fi задержек!
  if ((flags & 0x01) != 0 && title != 0x09) {
    uint8_t ackPkt[3] = { 0x03, (uint8_t)((counter + 1) & 0xFF), 0x09 };
    uint8_t sentB = 0, gotEcho = 0, rxCapLen = 0;
    uint8_t rxCap[8];
    uint8_t sendErr = executeKwpSendBlockOnBus(ackPkt, 3, 8, &sentB, &gotEcho, rxCap, &rxCapLen);
    if (sendErr != 0) {
      // status=5: блок принят, но локальный ACK 0x09 не прошёл
      uint8_t totalP = (uint8_t)(1 + len + 4 + rxCapLen);
      uint8_t hdr[4] = { PROTO_MAGIC, RSP_KWP_BLOCK, 5, totalP };
      uint8_t meta[1] = { len };
      uint8_t errMeta[4] = { sendErr, sentB, gotEcho, rxCapLen };
      tcpClient.write(hdr, 4);
      tcpClient.write(meta, 1);
      tcpClient.write(payload, (size_t)len);
      tcpClient.write(errMeta, 4);
      if (rxCapLen > 0) tcpClient.write(rxCap, rxCapLen);
      tcpClient.flush();
      return;
    }
  } else {
    delay(5);
  }

  uint8_t hdr[4] = { PROTO_MAGIC, RSP_KWP_BLOCK, 1, len };
  tcpClient.write(hdr, 4);
  tcpClient.write(payload, (size_t)len);
  tcpClient.flush();
}

static void handleKwpSendBlock(const uint8_t* packet, uint8_t totalLen) {
  kwpBlockSessionActive = true;
  uint32_t elapsed = millis() - lastRxBlockEndMs;
  uint32_t w3Wait = (elapsed < 5) ? (5 - elapsed) : 0;

  uint8_t sentB = 0, gotEcho = 0, rxCapLen = 0;
  uint8_t rxCap[8];
  uint8_t err = executeKwpSendBlockOnBus(packet, totalLen, w3Wait, &sentB, &gotEcho, rxCap, &rxCapLen);

  if (err == 0) {
    uint8_t rsp[5] = { PROTO_MAGIC, RSP_KWP_SEND_DONE, 1, 0, 0 };
    tcpClient.write(rsp, sizeof(rsp));
    tcpClient.flush();
  } else {
    uint8_t extraLen = (uint8_t)(2 + rxCapLen);
    uint8_t rsp[5 + 10];
    rsp[0] = PROTO_MAGIC;
    rsp[1] = RSP_KWP_SEND_DONE;
    rsp[2] = 0;
    rsp[3] = err;
    rsp[4] = extraLen;
    rsp[5] = sentB;
    rsp[6] = gotEcho;
    if (rxCapLen > 0) memcpy(&rsp[7], rxCap, rxCapLen);
    tcpClient.write(rsp, 5 + extraLen);
    tcpClient.flush();
  }
}

static void sendKwpConnectIdResponse(
    uint8_t status,
    uint8_t codeOrEcho,
    uint8_t kb1,
    uint8_t kb2,
    uint8_t blockFailStage,
    uint8_t numBlocks,
    const uint8_t* blocksBuf,
    size_t blocksPos,
    const uint8_t* extra,
    uint8_t extraLen) {
  uint8_t hdr[8] = {
    PROTO_MAGIC,
    RSP_KWP_CONNECT_ID,
    status,
    codeOrEcho,
    kb1,
    kb2,
    blockFailStage,
    numBlocks
  };
  tcpClient.write(hdr, sizeof(hdr));
  if (blocksPos > 0) {
    tcpClient.write(blocksBuf, blocksPos);
  }
  tcpClient.write(&extraLen, 1);
  if (extraLen > 0) {
    tcpClient.write(extra, extraLen);
  }
  tcpClient.flush();
}

static void handleKwpConnectAndId(uint8_t addr, uint16_t baud) {
  kwpBlockSessionActive = true;
  if (!usbDeviceReady) {
    sendKwpConnectIdResponse(0, 1, 0, 0, 0, 0, nullptr, 0, nullptr, 0);
    return;
  }

  if (!execute5BaudInit(addr, baud)) {
    sendKwpConnectIdResponse(0, 2, 0, 0, 0, 0, nullptr, 0, nullptr, 0);
    return;
  }

  uint8_t unexp[12];
  uint8_t unexpCount = 0;
  bool syncFound = false;
  uint32_t syncStart = millis();

  while (millis() - syncStart < 3200) {
    int32_t rem = 3200 - (int32_t)(millis() - syncStart);
    if (rem <= 0) break;
    int b = nextRxByteBlocking((uint32_t)(rem < 200 ? rem : 200));
    if (b == 0x55) {
      syncFound = true;
      break;
    } else if (b >= 0 && unexpCount < sizeof(unexp)) {
      unexp[unexpCount++] = (uint8_t)b;
    }
  }

  if (!syncFound) {
    sendKwpConnectIdResponse(0, 3, 0, 0, 0, 0, nullptr, 0, unexp, unexpCount);
    return;
  }

  int kb1 = nextRxByteBlocking(1000);
  if (kb1 < 0) {
    sendKwpConnectIdResponse(0, 4, 0, 0, 0, 0, nullptr, 0, nullptr, 0);
    return;
  }

  int kb2 = nextRxByteBlocking(1000);
  if (kb2 < 0) {
    sendKwpConnectIdResponse(0, 5, (uint8_t)kb1, 0, 0, 0, nullptr, 0, nullptr, 0);
    return;
  }

  // Выдерживаем W4 = 30 мс на ESP32 и сразу без Wi-Fi задержек читаем все блоки ID до 0x09!
  delay(30);
  uint8_t compKb2 = (uint8_t)(kb2 ^ 0xFF);
  bool wrote = kklWriteBytes(&compKb2, 1);
  bool gotEcho = wrote ? eatTxEcho(compKb2, 80) : false;

  uint8_t blocksBuf[512];
  size_t blocksPos = 0;
  uint8_t numBlocks = 0;
  uint8_t blockFailStage = 0;
  uint8_t errExtra[20];
  uint8_t errExtraLen = 0;
  bool idDone = false;

  for (int bIdx = 0; bIdx < 10; bIdx++) {
    uint8_t blkPayload[64];
    uint8_t blkLen = 0;
    uint8_t rxExtra[16];
    uint8_t rxExtraLen = 0;
    uint8_t rxErr = recvSingleBlockOnBus(bIdx == 0 ? 1800 : 1500, blkPayload, &blkLen, rxExtra, &rxExtraLen);

    if ((rxErr == 0 || rxErr == 6) && blkLen >= 3 && (blocksPos + 1 + blkLen <= sizeof(blocksBuf))) {
      blocksBuf[blocksPos++] = blkLen;
      memcpy(&blocksBuf[blocksPos], blkPayload, blkLen);
      blocksPos += blkLen;
      numBlocks++;
    }

    if (rxErr != 0) {
      blockFailStage = rxErr;
      errExtraLen = rxExtraLen;
      if (rxExtraLen > 0) memcpy(errExtra, rxExtra, rxExtraLen);
      break;
    }

    uint8_t cnt = blkPayload[1];
    uint8_t title = blkPayload[2];
    if (title == 0x09) {
      idDone = true;
      break;
    }

    uint8_t ackPkt[3] = { 0x03, (uint8_t)((cnt + 1) & 0xFF), 0x09 };
    uint8_t sentB = 0, gotAckEcho = 0, rxCapLen = 0;
    uint8_t rxCap[8];
    uint8_t sendErr = executeKwpSendBlockOnBus(ackPkt, 3, 8, &sentB, &gotAckEcho, rxCap, &rxCapLen);
    if (sendErr != 0) {
      blockFailStage = 5;
      errExtra[0] = sendErr;
      errExtra[1] = sentB;
      errExtra[2] = gotAckEcho;
      if (rxCapLen > 0) memcpy(&errExtra[3], rxCap, rxCapLen);
      errExtraLen = (uint8_t)(3 + rxCapLen);
      break;
    }
  }

  if (!idDone && blockFailStage == 0) {
    blockFailStage = 7;
  }

  sendKwpConnectIdResponse(
    idDone ? 1 : 6,
    (uint8_t)(gotEcho ? 1 : 0),
    (uint8_t)kb1,
    (uint8_t)kb2,
    blockFailStage,
    numBlocks,
    blocksBuf,
    blocksPos,
    errExtra,
    errExtraLen
  );
}

static void handleKwpXfer(uint8_t modeFlags, uint16_t timeoutMs, const uint8_t* packet, uint8_t totalLen) {
  kwpBlockSessionActive = true;
  uint32_t elapsed = millis() - lastRxBlockEndMs;
  uint32_t w3Wait = (elapsed < 5) ? (5 - elapsed) : 0;

  uint8_t sentB = 0, gotEcho = 0, rxCapLen = 0;
  uint8_t rxCap[8];
  uint8_t sendErr = executeKwpSendBlockOnBus(packet, totalLen, w3Wait, &sentB, &gotEcho, rxCap, &rxCapLen);

  uint8_t blocksBuf[600];
  size_t blocksPos = 0;
  uint8_t numBlocks = 0;
  uint8_t failStage = 0;
  uint8_t failCode = 0;
  uint8_t extra[20];
  uint8_t extraLen = 0;

  if (sendErr != 0) {
    failStage = 1;
    failCode = sendErr;
    extra[0] = sentB;
    extra[1] = gotEcho;
    if (rxCapLen > 0) memcpy(&extra[2], rxCap, rxCapLen);
    extraLen = (uint8_t)(2 + rxCapLen);
  } else if ((modeFlags & 0x03) != 0) {
    bool readUntilEnd = (modeFlags & 0x02) != 0;
    int maxBlks = readUntilEnd ? 12 : 1;

    for (int i = 0; i < maxBlks; i++) {
      uint8_t blkPayload[64];
      uint8_t blkLen = 0;
      uint8_t rxExtra[16];
      uint8_t rxExtraLen = 0;
      uint8_t rxErr = recvSingleBlockOnBus(i == 0 ? timeoutMs : 1500, blkPayload, &blkLen, rxExtra, &rxExtraLen);

      if ((rxErr == 0 || rxErr == 6) && blkLen >= 3 && (blocksPos + 1 + blkLen <= sizeof(blocksBuf))) {
        blocksBuf[blocksPos++] = blkLen;
        memcpy(&blocksBuf[blocksPos], blkPayload, blkLen);
        blocksPos += blkLen;
        numBlocks++;
      }

      if (rxErr != 0) {
        failStage = 2;
        failCode = rxErr;
        if (rxExtraLen > 0) memcpy(extra, rxExtra, rxExtraLen);
        extraLen = rxExtraLen;
        break;
      }

      if (!readUntilEnd) {
        break;
      }

      uint8_t cnt = blkPayload[1];
      uint8_t title = blkPayload[2];
      if (title == 0x09 || title == 0x0A) {
        break;
      }

      uint8_t ackPkt[3] = { 0x03, (uint8_t)((cnt + 1) & 0xFF), 0x09 };
      uint8_t ackSentB = 0, ackEcho = 0, ackCapLen = 0;
      uint8_t ackCap[8];
      uint8_t ackErr = executeKwpSendBlockOnBus(ackPkt, 3, 8, &ackSentB, &ackEcho, ackCap, &ackCapLen);
      if (ackErr != 0) {
        failStage = 3;
        failCode = ackErr;
        extra[0] = ackSentB;
        extra[1] = ackEcho;
        if (ackCapLen > 0) memcpy(&extra[2], ackCap, ackCapLen);
        extraLen = (uint8_t)(2 + ackCapLen);
        break;
      }
    }
  }

  uint8_t hdr[6] = {
    PROTO_MAGIC,
    RSP_KWP_XFER,
    (uint8_t)(failStage == 0 ? 1 : 0),
    failStage,
    failCode,
    numBlocks
  };
  tcpClient.write(hdr, sizeof(hdr));
  if (blocksPos > 0) {
    tcpClient.write(blocksBuf, blocksPos);
  }
  tcpClient.write(&extraLen, 1);
  if (extraLen > 0) {
    tcpClient.write(extra, extraLen);
  }
  tcpClient.flush();
}

static void forwardUsbRxToTcp() {
  if (!tcpClient || !tcpClient.connected()) return;
  uint8_t buf[240];
  size_t n = popRxBytes(buf, sizeof(buf));
  if (n > 0) {
    uint8_t hdr[3] = { PROTO_MAGIC, RSP_RX_DATA, (uint8_t)n };
    tcpClient.write(hdr, 3);
    tcpClient.write(buf, n);
    tcpClient.flush();
  }
}

static int readTcpByteBlocking(uint32_t timeoutMs = 200) {
  uint32_t start = millis();
  while (tcpClient.connected()) {
    if (tcpClient.available() > 0) {
      return tcpClient.read();
    }
    if (millis() - start >= timeoutMs) return -1;
    delay(1);
  }
  return -1;
}

static void handleIncomingTcpCommands() {
  while (tcpClient && tcpClient.connected() && tcpClient.available() > 0) {
    int magic = tcpClient.read();
    if (magic != PROTO_MAGIC) continue;

    int cmd = readTcpByteBlocking();
    if (cmd < 0) break;

    switch (cmd) {
      case CMD_5BAUD_INIT: {
        kwpBlockSessionActive = false;
        int addr = readTcpByteBlocking();
        int bHi = readTcpByteBlocking();
        int bLo = readTcpByteBlocking();
        if (addr < 0 || bHi < 0 || bLo < 0) break;

        uint16_t baud = ((uint16_t)(bHi & 0xFF) << 8) | (uint16_t)(bLo & 0xFF);
        if (!usbDeviceReady) {
          sendTcp5BaudResponse(false, 1);
        } else {
          bool ok = execute5BaudInit((uint8_t)addr, baud);
          sendTcp5BaudResponse(ok, ok ? 0 : 3);
        }
        break;
      }

      case CMD_TX_DATA: {
        kwpBlockSessionActive = false;
        int len = readTcpByteBlocking();
        if (len <= 0 || len > 240) break;
        uint8_t txBuf[240];
        bool complete = true;
        for (int i = 0; i < len; i++) {
          int b = readTcpByteBlocking();
          if (b < 0) { complete = false; break; }
          txBuf[i] = (uint8_t)b;
        }
        if (complete && usbDeviceReady) {
          kklWriteBytes(txBuf, (size_t)len);
        }
        break;
      }

      case CMD_CLEAR_BUF: {
        if (usbDeviceReady) kklPurgeBuffers();
        else clearRxRing();
        break;
      }

      case CMD_PING_INFO: {
        sendTcpInfoResponse();
        break;
      }

      case CMD_KWP_CONNECT: {
        int addr = readTcpByteBlocking();
        int bHi = readTcpByteBlocking();
        int bLo = readTcpByteBlocking();
        if (addr < 0 || bHi < 0 || bLo < 0) break;
        uint16_t baud = ((uint16_t)(bHi & 0xFF) << 8) | (uint16_t)(bLo & 0xFF);
        handleKwpConnect((uint8_t)addr, baud);
        break;
      }

      case CMD_KWP_RECV_BLOCK: {
        int tHi = readTcpByteBlocking();
        int tLo = readTcpByteBlocking();
        int flags = readTcpByteBlocking();
        if (tHi < 0 || tLo < 0 || flags < 0) break;
        uint16_t timeoutMs = ((uint16_t)(tHi & 0xFF) << 8) | (uint16_t)(tLo & 0xFF);
        handleKwpRecvBlock(timeoutMs, (uint8_t)flags);
        break;
      }

      case CMD_KWP_SEND_BLOCK: {
        int totalLen = readTcpByteBlocking();
        if (totalLen < 3 || totalLen > 64) break;
        uint8_t pkt[64];
        bool complete = true;
        for (int i = 0; i < totalLen; i++) {
          int b = readTcpByteBlocking();
          if (b < 0) { complete = false; break; }
          pkt[i] = (uint8_t)b;
        }
        if (complete) {
          handleKwpSendBlock(pkt, (uint8_t)totalLen);
        }
        break;
      }

      case CMD_KWP_CONNECT_ID: {
        int addr = readTcpByteBlocking();
        int bHi = readTcpByteBlocking();
        int bLo = readTcpByteBlocking();
        if (addr < 0 || bHi < 0 || bLo < 0) break;
        uint16_t baud = ((uint16_t)(bHi & 0xFF) << 8) | (uint16_t)(bLo & 0xFF);
        handleKwpConnectAndId((uint8_t)addr, baud);
        break;
      }

      case CMD_KWP_XFER: {
        int modeFlags = readTcpByteBlocking();
        int tHi = readTcpByteBlocking();
        int tLo = readTcpByteBlocking();
        int totalLen = readTcpByteBlocking();
        if (modeFlags < 0 || tHi < 0 || tLo < 0 || totalLen < 3 || totalLen > 64) break;
        uint8_t pkt[64];
        bool complete = true;
        for (int i = 0; i < totalLen; i++) {
          int b = readTcpByteBlocking();
          if (b < 0) { complete = false; break; }
          pkt[i] = (uint8_t)b;
        }
        if (complete) {
          uint16_t timeoutMs = ((uint16_t)(tHi & 0xFF) << 8) | (uint16_t)(tLo & 0xFF);
          handleKwpXfer((uint8_t)modeFlags, timeoutMs, pkt, (uint8_t)totalLen);
        }
        break;
      }
    }
  }
}

void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println("\n=== VENTO KWP1281 ESP32-S3 SUPERMINI WI-FI BRIDGE ===");

  ctrlSem = xSemaphoreCreateBinary();
  txSem = xSemaphoreCreateBinary();
  xSemaphoreGive(txSem);

  usb_host_config_t hostCfg = {
    .skip_phy_setup = false,
    .intr_flags = ESP_INTR_FLAG_LEVEL1
  };
  esp_err_t hostErr = usb_host_install(&hostCfg);
  if (hostErr != ESP_OK) {
    Serial.printf("ОШИБКА usb_host_install (0x%x)! Проверьте USB CDC On Boot = Disabled!\n", (int)hostErr);
  } else {
    ESP_ERROR_CHECK(usb_host_transfer_alloc(64, 0, &ctrlTransfer));
    ESP_ERROR_CHECK(usb_host_transfer_alloc(256, 0, &txTransfer));
    xTaskCreatePinnedToCore(usbHostLibTask, "usb_host_lib", 4096, nullptr, 5, nullptr, 0);
    xTaskCreatePinnedToCore(usbClientTask, "usb_client", 4096, nullptr, 5, nullptr, 0);
  }

  WiFi.persistent(false);
  WiFi.disconnect(true, true);
  delay(100);

  if (USE_STA_WIFI) {
    WiFi.mode(WIFI_STA);
    WiFi.begin(STA_SSID, STA_PASS);
    Serial.printf("Подключение к Wi-Fi %s", STA_SSID);
    uint32_t start = millis();
    while (WiFi.status() != WL_CONNECTED && millis() - start < 12000) {
      delay(300);
      Serial.print(".");
    }
    Serial.println();
    if (WiFi.status() == WL_CONNECTED) {
      Serial.print("IP адрес ESP32-S3 SuperMini: ");
      Serial.println(WiFi.localIP());
    }
  } else {
    WiFi.mode(WIFI_AP);
    delay(100);
    WiFi.softAPConfig(IPAddress(192, 168, 4, 1), IPAddress(192, 168, 4, 1), IPAddress(255, 255, 255, 0));
    WiFi.softAP(AP_SSID, AP_PASS, 6, 0, 4);
    WiFi.onEvent([](WiFiEvent_t event, WiFiEventInfo_t info) {
      if (event == ARDUINO_EVENT_WIFI_AP_STACONNECTED) {
        Serial.println("Wi-Fi клиент подключился к точке доступа.");
      } else if (event == ARDUINO_EVENT_WIFI_AP_STADISCONNECTED) {
        Serial.println("Wi-Fi клиент отключился от точки доступа.");
      }
    });
    Serial.printf("Точка доступа запущена (канал 6): SSID=%s PASS=%s\n", AP_SSID, AP_PASS);
    Serial.print("IP адрес моста: ");
    Serial.println(WiFi.softAPIP());
  }

  WiFi.setSleep(false);
  WiFi.setTxPower(WIFI_POWER_15dBm);
  tcpServer.begin();
  tcpServer.setNoDelay(true);
  Serial.printf("TCP сервер KWP1281 слушает порт %u\n", TCP_PORT);
}

void loop() {
  if (tcpServer.hasClient()) {
#if defined(ESP_ARDUINO_VERSION) && ESP_ARDUINO_VERSION >= ESP_ARDUINO_VERSION_VAL(3, 0, 0)
    WiFiClient newClient = tcpServer.accept();
#else
    WiFiClient newClient = tcpServer.available();
#endif
    if (newClient) {
      if (tcpClient && tcpClient.connected()) {
        tcpClient.stop();
      }
      tcpClient = newClient;
      tcpClient.setNoDelay(true);
      kwpBlockSessionActive = false;
      clearRxRing();
      Serial.println("Android клиент подключён по Wi-Fi!");
    }
  }

  if (tcpClient && tcpClient.connected()) {
    handleIncomingTcpCommands();
    if (!kwpBlockSessionActive) {
      forwardUsbRxToTcp();
    }
    if (!tcpClient.available() && rxHead == rxTail && pushedBackByte < 0) {
      delay(1);
    }
  } else if (tcpClient) {
    tcpClient.stop();
    kwpBlockSessionActive = false;
    if (usbDeviceReady) kklSetBreak(false);
    Serial.println("Android клиент отключён.");
    delay(1);
  } else {
    kwpBlockSessionActive = false;
    delay(1);
  }
}
