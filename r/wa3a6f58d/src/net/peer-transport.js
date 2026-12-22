// Transport gry wspólnej: biblioteka PeerJS (vendor/peerjs) i jej publiczny broker 0.peerjs.com.
// Wczytywana dopiero przy wejściu do pokoju; gra solo nie wysyła nic poza własny serwer.
// Broker pośredniczy tylko w zestawieniu połączenia (identyfikator miejsca, adresy sieciowe);
// pozycje, nicki i czat idą bezpośrednio między przeglądarkami (WebRTC).
let loading = null;

export function loadPeerTransport() {
  if (!loading) {
    loading = import('peerjs').then(() => {
      const Peer = globalThis.Peer || (globalThis.peerjs && globalThis.peerjs.Peer);
      if (typeof Peer !== 'function') throw new Error('PeerJS niedostępny');
      if (typeof globalThis.RTCPeerConnection !== 'function') throw new Error('Przeglądarka bez WebRTC');
      return { create: id => new Peer(id, { debug: 0 }) };
    });
    loading.catch(() => { loading = null; });     // następna próba wczyta bibliotekę od nowa
  }
  return loading;
}
