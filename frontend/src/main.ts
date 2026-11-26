import { createApp } from 'vue'
import App from './App.vue'
import router from './router'
import './styles/brand.css'

createApp(App)
  .use(router)
  .mount('#app')