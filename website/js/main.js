function loadApp()
{
    new AppViewportStabilizer().install();

    // The saved language is applied once the settings are read (MenuNavigator._boot).
    appTranslator.addCatalog(AppMenuTranslations.CATALOG)
        .addCatalog(DoomTranslations.CATALOG)
        .setFallbackLanguage('en')
        .setLanguage('zh');

    doomImageAssets.load();
    doomFinaleTexts.load();
    doomLevelPatches.load();
    if (typeof HdTexturePipeline !== 'undefined') {
        HdTexturePipeline.getInstance().loadOverrides();
    }
    if (typeof CustomEnemyManager !== 'undefined') {
        CustomEnemyManager.getInstance().load();
    }

    AppMenuSound.setPlayer((event) => doomSound.playUi('menu/' + event));

    loader.world().setUserClass(DoomUser);

    const menu = new MenuNavigator();
    menu.start();
}

appBootstrap.setReadyCallback(loadApp);
