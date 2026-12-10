/**
 * Blueprint als Plugin-Einstieg (FL-16): der Code liegt in `src/blueprint/`, haengt aber nicht am Core-Bundle,
 * damit das Core-Budget unberuehrt bleibt. Der Build findet diesen Ordner automatisch.
 */
export {
  blueprint,
  checkPins,
  definePinType,
  needsConversion,
  wouldCycle,
} from '../../blueprint/index.ts';
