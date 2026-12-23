// Lista sprzętów do wyboru. Kolejność jest też numerem sprzętu w migawce sieciowej (SNAP.VEHICLE w net/protocol.js),
// więc nowe pozycje dopisuje się na końcu. Bez zależności: czytają to ustawienia, menu i wybór sprzętu.
export const VEHICLE_IDS = ['skateboard', 'bmx'];
export const VEHICLE_DEFAULT = 'skateboard';
export const VEHICLE_TEXT = { skateboard: 'Deskorolka', bmx: 'BMX' };
export const vehicleIndex = id => Math.max(0, VEHICLE_IDS.indexOf(id));
