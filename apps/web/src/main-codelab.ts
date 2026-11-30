import './browser-crypto';
import { createApp } from 'vue';
import { createPinia } from 'pinia';
import AppCodeLab from './AppCodeLab.vue';
import router from './router-codelab';
import { spotlight } from './directives/spotlight';
import { reveal } from './directives/reveal';
// Consolidated 6-layer Glass Lab stylesheet architecture:
// 1. tokens -> 2. legacy-base -> 3. base -> 4. components -> 5. coursework -> 6. motion
import './styles/glass/tokens.css';
import './styles/glass/legacy-base.css';
import './styles/glass/base.css';
import './styles/glass/components.css';
import './styles/glass/coursework.css';
import './styles/glass/motion.css';
import { GlassLab } from './glass';

const app = createApp(AppCodeLab);
const pinia = createPinia();

app.use(pinia);
app.use(GlassLab);
app.use(router);
app.directive('spotlight', spotlight);
app.directive('reveal', reveal);

app.mount('#app');
