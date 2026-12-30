import { useCallback, useEffect, useRef, useState } from "react";

import SensitiveWarningDialog from "../components/SensitiveWarningDialog";
import { detectSensitive, maskSensitive } from "../utils/sensitive";

/**
 * Asks "send private information?" before a text leaves the device.
 *
 *   const { review, dialog, pending } = useSensitiveGuard();
 *   const toSend = await review(text);   // text, the masked text, or null
 *   if (toSend === null) return;         // the person chose to edit it
 *   ...
 *   return <>{dialog} ...</>
 *
 * Text without private details is returned straight away (no pop-up).
 */
function useSensitiveGuard() {
  const [request, setRequest] = useState(null);
  const requestRef = useRef(null);
  requestRef.current = request;

  const review = useCallback((value) => {
    const found = detectSensitive(value);

    if (!found.length) return Promise.resolve(value);

    return new Promise((resolve) => {
      setRequest({ value, found, resolve });
    });
  }, []);

  const finish = (result) => {
    request?.resolve(result);
    setRequest(null);
  };

  // leaving the screen with the pop-up open = "do not send"
  useEffect(
    () => () => requestRef.current?.resolve(null),
    []
  );

  const dialog = request ? (
    <SensitiveWarningDialog
      text={request.value}
      found={request.found}
      onEdit={() => finish(null)}
      onMasked={() =>
        finish(maskSensitive(request.value, request.found))
      }
      onSend={() => finish(request.value)}
    />
  ) : null;

  return { review, dialog, pending: !!request };
}

export default useSensitiveGuard;
