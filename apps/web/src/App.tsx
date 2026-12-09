import { useEffect, useState } from 'react';
import { api, type ServerInfo } from './api';
import { Layout } from './components/Layout';
import { matchRoute, type Route, usePath } from './lib/router';
import { ServerInfoContext } from './lib/server-info';
import { Home } from './pages/Home';
import { Kiosk } from './pages/Kiosk';
import { Machine } from './pages/Machine';
import { Operator } from './pages/Operator';
import { Poster } from './pages/Poster';
import { Receipt } from './pages/Receipt';
import { StationEditor } from './pages/StationEditor';
import { TestCharge } from './pages/TestCharge';
import { XRay } from './pages/XRay';

export function App() {
  const route = matchRoute(usePath());
  const [info, setInfo] = useState<ServerInfo | null>(null);
  useEffect(() => {
    api
      .info()
      .then(setInfo)
      .catch(() => {
        setInfo(null);
      });
  }, []);

  return <ServerInfoContext value={info}>{screen(route, info)}</ServerInfoContext>;
}

function screen(route: Route, info: ServerInfo | null) {
  switch (route.name) {
    case 'home':
      return <Home />;
    case 'operator':
      return <Operator />;
    case 'kiosk':
      return <Kiosk key={route.stationId} stationId={route.stationId} />;
    case 'receipt':
      return <Receipt key={route.id} id={route.id} info={info} />;
    case 'machine':
      return <Machine key={route.stationId} stationId={route.stationId} />;
    case 'stationEditor':
      return <StationEditor key={route.stationId ?? 'nueva'} stationId={route.stationId} />;
    case 'testCharge':
      return <TestCharge />;
    case 'xray':
      return <XRay key={route.ref} reference={route.ref} />;
    case 'poster':
      return <Poster key={route.stationId} stationId={route.stationId} />;
    case 'notFound':
      return (
        <Layout title="Página no encontrada">
          <section className="card narrow">
            <h1 tabIndex={-1}>Página no encontrada</h1>
          </section>
        </Layout>
      );
  }
}
