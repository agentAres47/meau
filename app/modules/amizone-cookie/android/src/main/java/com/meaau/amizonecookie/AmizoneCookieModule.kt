package com.meaau.amizonecookie

import android.webkit.CookieManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class AmizoneCookieModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("AmizoneCookie")

    // Returns the student portal's login cookies, then forgets them on the phone.
    // The site is fixed here so nothing else can be read. Cloudflare's own cookies
    // vouch for this phone, not our server, so they are left out.
    Function("take") {
      val jar = CookieManager.getInstance()
      val cookies = jar.getCookie("https://s.amizone.net/").orEmpty()
        .split("; ")
        .filter { it.isNotEmpty() && !it.startsWith("cf_") && !it.startsWith("__cf") && !it.startsWith("_cf") }
        .joinToString("; ")
      jar.removeAllCookies(null)
      cookies
    }
  }
}
