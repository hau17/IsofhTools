import { useCallback, useEffect, useRef, useState } from 'react';
import { systemService } from '../services/index.js';

const POLL_MS = 30000;

/** Trạng thái VPN theo site đang chọn; tự cập nhật định kỳ. */
export function useVpnStatus(siteId) {
  const [status, setStatus] = useState(null);
  const [checking, setChecking] = useState(false);
  const reqId = useRef(0);

  const check = useCallback(
    async (force = false) => {
      const id = ++reqId.current;
      setChecking(true);
      try {
        const data = await systemService.vpnStatus(siteId, force);
        if (id === reqId.current) setStatus(data);
      } catch (err) {
        if (id === reqId.current) setStatus({ status: 'unknown', message: err.message });
      } finally {
        if (id === reqId.current) setChecking(false);
      }
    },
    [siteId],
  );

  useEffect(() => {
    check();
    const timer = setInterval(() => check(), POLL_MS);
    return () => clearInterval(timer);
  }, [check]);

  return { status, checking, refresh: () => check(true), setStatus };
}
