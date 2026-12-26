import classNames from 'classnames';
import omit from 'lodash.omit';
import PropTypes from 'prop-types';
import React, {useEffect} from 'react';
import {hideMenu as hideReactContextMenu} from 'react-contextmenu';
import {defineMessages, FormattedMessage, injectIntl, intlShape} from 'react-intl';
import {connect} from 'react-redux';
import MediaQuery from 'react-responsive';
import {Tab, Tabs, TabList, TabPanel} from 'react-tabs';
import tabStyles from 'react-tabs/style/react-tabs.css';
import VM from 'scratch-vm';

import Blocks from '../../containers/blocks.jsx';
import CostumeTab from '../../containers/costume-tab.jsx';
import TargetPane from '../../containers/target-pane.jsx';
import SoundTab from '../../containers/sound-tab.jsx';
import StageWrapper from '../../containers/stage-wrapper.jsx';
import Loader from '../loader/loader.jsx';
import Box from '../box/box.jsx';
import AstoWindow from '../asto-window/asto-window.jsx';
import AstoDock from '../asto-dock/asto-dock.jsx';
import AstoProjectExplorer from '../asto-project-explorer/asto-project-explorer.jsx';
import BilupCollabModal from '../bilup-collab-modal/bilup-collab-modal.jsx';
import AstoMusicSpectrum from '../asto-music-box/asto-music-spectrum.jsx';
import AstoMusicBox from '../asto-music-box/asto-music-box.jsx';
import AstoTerminal from '../asto-terminal/asto-terminal.jsx';
import {openAstoWindow, closeAstoWindow} from '../../reducers/asto-windows';
import {BLOCKS_TAB_INDEX, PROJECT_TAB_INDEX} from '../../reducers/editor-tab';
import {
    openSettingsModal,
    openExtensionLibrary,
    openRestorePointModal,
    openSpriteLibrary,
    openCostumeLibrary,
    openBackdropLibrary,
    openSoundLibrary,
    openSoundRecorder,
    openFontsModal
} from '../../reducers/modals';
import {setLaunchOrigin, OPENABLE_WINDOWS} from '../../lib/asto-window-registry';
import {on, emit as busEmit} from '../../lib/asto-tools-bus';
import MenuBar from '../menu-bar/menu-bar.jsx';
import CostumeLibrary from '../../containers/costume-library.jsx';
import BackdropLibrary from '../../containers/backdrop-library.jsx';
import Watermark from '../../containers/watermark.jsx';

import Backpack from '../../containers/backpack.jsx';
import BrowserModal from '../browser-modal/browser-modal.jsx';
import TipsLibrary from '../../containers/tips-library.jsx';
import Cards from '../../containers/cards.jsx';
import Alerts from '../../containers/alerts.jsx';
import DragLayer from '../../containers/drag-layer.jsx';
import ConnectionModal from '../../containers/connection-modal.jsx';
import TelemetryModal from '../telemetry-modal/telemetry-modal.jsx';
import TWUsernameModal from '../../containers/tw-username-modal.jsx';
import TWSettingsModal from '../../containers/tw-settings-modal.jsx';
import TWSecurityManager from '../../containers/tw-security-manager.jsx';
import TWCustomExtensionModal from '../../containers/tw-custom-extension-modal.jsx';
import TWRestorePointManager from '../../containers/tw-restore-point-manager.jsx';
import TWFontsModal from '../../containers/tw-fonts-modal.jsx';
import TWUnknownPlatformModal from '../../containers/tw-unknown-platform-modal.jsx';
import TWInvalidProjectModal from '../../containers/tw-invalid-project-modal.jsx';

import {STAGE_SIZE_MODES, FIXED_WIDTH, UNCONSTRAINED_NON_STAGE_WIDTH} from '../../lib/layout-constants';
import {resolveStageSize} from '../../lib/screen-utils';
import {Theme} from '../../lib/themes';

import {isRendererSupported, isBrowserSupported} from '../../lib/tw-environment-support-prober';

import styles from './gui.css';
import addExtensionIcon from './icon--extensions.svg';
import codeIcon from '!../../lib/tw-recolor/build!./icon--code.svg';
import costumesIcon from '!../../lib/tw-recolor/build!./icon--costumes.svg';
import soundsIcon from '!../../lib/tw-recolor/build!./icon--sounds.svg';
import projectIcon from '!../../lib/tw-recolor/build!./icon--project.svg';

const messages = defineMessages({
    addExtension: {
        id: 'gui.gui.addExtension',
        description: 'Button to add an extension in the target pane',
        defaultMessage: 'Add Extension'
    }
});

const getFullscreenBackgroundColor = () => {
    const params = new URLSearchParams(location.search);
    if (params.has('fullscreen-background')) {
        return params.get('fullscreen-background');
    }
    if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
        return '#111';
    }
    return 'white';
};

const fullscreenBackgroundColor = getFullscreenBackgroundColor();

/**
 * ASTO: 展开 CSS 变量引用（如 var(--looks-secondary)）为可直接使用的颜色值。
 * @param {string} value - CSS 颜色或变量引用
 * @returns {string} 解析后的颜色值，无法解析时返回空串
 */
const resolveCSSColor = value => {
    let color = String(value || '').trim();
    for (let i = 0; i < 4; i++) {
        const match = color.match(/^var\((--[\w-]+)\)$/);
        if (!match || typeof document === 'undefined') break;
        const raw = getComputedStyle(document.documentElement).getPropertyValue(match[1]);
        color = raw.trim();
    }
    return /^#|^rgb\(|^hsl\(/i.test(color) ? color : '';
};

/**
 * ASTO: 读取编辑器当前主题，供打包器 iframe 跟随。
 * 浅色主题取菜单栏的品牌色，暗色主题取品牌蓝（菜单栏灰底在深色界面里对比度不足）。
 * @param {object} theme - 当前 Theme 实例
 * @returns {object} 含 theme（light/dark）与 accent（CSS 颜色）的对象
 */
const getPackagerThemeInfo = theme => {
    const isDark = !!(theme && typeof theme.isDark === 'function' && theme.isDark());
    const style = typeof document !== 'undefined' && document.documentElement ?
        getComputedStyle(document.documentElement) : null;
    const menuBg = style ? resolveCSSColor(style.getPropertyValue('--menu-bar-background')) : '';
    const brand = style ? resolveCSSColor(style.getPropertyValue('--looks-secondary')) : '';
    return {
        theme: isDark ? 'dark' : 'light',
        accent: (isDark ? brand : menuBg) || brand || menuBg || ''
    };
};

const GUIComponent = props => {
    const {
        accountNavOpen,
        activeTabIndex,
        alertsVisible,
        authorId,
        authorThumbnailUrl,
        authorUsername,
        basePath,
        backdropLibraryVisible,
        backpackHost,
        backpackVisible,
        blocksId,
        blocksTabVisible,
        cardsVisible,
        canChangeLanguage,
        canChangeTheme,
        canCreateNew,
        canEditTitle,
        canManageFiles,
        canRemix,
        canSave,
        canCreateCopy,
        canShare,
        canUseCloud,
        children,
        connectionModalVisible,
        costumeLibraryVisible,
        costumesTabVisible,
        customStageSize,
        enableCommunity,
        intl,
        isCreating,
        isEmbedded,
        isFullScreen,
        isPlayerOnly,
        isRtl,
        isShared,
        isWindowFullScreen,
        isTelemetryEnabled,
        isTotallyNormal,
        loading,
        logo,
        renderLogin,
        onClickAbout,
        onClickAccountNav,
        onCloseAccountNav,
        onClickAddonSettings,
        onClickDesktopSettings,
        onClickNewWindow,
        onClickPackager,
        onLogOut,
        onOpenRegistration,
        onToggleLoginOpen,
        onActivateCostumesTab,
        onActivateSoundsTab,
        onActivateTab,
        onClickLogo,
        onExtensionButtonClick,
        onOpenCustomExtensionModal,
        onProjectTelemetryEvent,
        onRequestCloseBackdropLibrary,
        onRequestCloseCostumeLibrary,
        onRequestCloseTelemetryModal,
        onSeeCommunity,
        onShare,
        onShowPrivacyPolicy,
        onStartSelectingFileUpload,
        onTelemetryModalCancel,
        onTelemetryModalOptIn,
        onTelemetryModalOptOut,
        securityManager,
        showComingSoon,
        showOpenFilePicker,
        showSaveFilePicker,
        soundsTabVisible,
        stageSizeMode,
        targetIsStage,
        telemetryModalVisible,
        theme,
        tipsLibraryVisible,
        usernameModalVisible,
        settingsModalVisible,
        customExtensionModalVisible,
        fontsModalVisible,
        unknownPlatformModalVisible,
        invalidProjectModalVisible,
        astoWindows,
        vm,
        projectTitle,
        ...componentProps
    } = omit(props, 'dispatch');
    const dispatch = props.dispatch;

    // ASTO: 终端 / DOCK 统一弹窗启动指令（单个或一键打开全部弹窗）
    useEffect(() => {
        const launch = id => {
            if (!dispatch) return;
            switch (id) {
            case 'packager': dispatch(openAstoWindow('packager')); break;
            case 'addons': dispatch(openAstoWindow('addons', '')); break;
            case 'settings': dispatch(openSettingsModal()); break;
            case 'terminal': busEmit('terminal:open'); break;
            case 'musicbox': busEmit('music:panel', {open: true}); break;
            case 'collab': busEmit('collab:open'); break;
            case 'extensionLibrary': dispatch(openExtensionLibrary()); break;
            case 'restorePoints': dispatch(openRestorePointModal()); break;
            case 'spriteLibrary': dispatch(openSpriteLibrary()); break;
            case 'costumeLibrary': dispatch(openCostumeLibrary()); break;
            case 'backdropLibrary': dispatch(openBackdropLibrary()); break;
            case 'soundLibrary': dispatch(openSoundLibrary()); break;
            case 'soundRecorder': dispatch(openSoundRecorder()); break;
            case 'fonts': dispatch(openFontsModal()); break;
            default: break;
            }
        };
        const timers = [];
        const unsubOne = on('asto:open-window', launch);
        const unsubAll = on('asto:open-all-windows', () => {
            // 从菜单/终端触发，不沿用上一次点击坐标；由窗口级联偏移自然错开
            setLaunchOrigin(null);
            OPENABLE_WINDOWS.forEach((entry, i) => {
                timers.push(setTimeout(() => launch(entry.id), i * 45));
            });
        });
        return () => {
            unsubOne();
            unsubAll();
            timers.forEach(timer => clearTimeout(timer));
        };
    }, [dispatch]);

    // ASTO: 点击空白处关闭所有右键菜单（含 react-contextmenu 与 Blockly 菜单）。
    // 库自带的 handleOutsideClick 在工作区点击时被 Blockly stopPropagation 拦截，此处用捕获阶段兜底。
    useEffect(() => {
        const onOutsideDown = e => {
            if (e.button !== 0) return; // 右键由各菜单自己处理
            const menu = e.target.closest && e.target.closest('nav.react-contextmenu');
            if (!menu) hideReactContextMenu();
        };
        document.addEventListener('mousedown', onOutsideDown, true);
        return () => document.removeEventListener('mousedown', onOutsideDown, true);
    }, []);

    // ASTO: 舞台尺寸切换后补一次 Blockly 重排，修复积木区右侧空白。
    // 舞台列宽有 300ms 过渡动画，Scratch 自身在动画起始（中间态）算了一次 resize，
    // 动画结束后 svg 宽度停留在旧值、容器已变宽，右侧露出大片空白。
    // 这里在动画结束后再派发一次 resize，让 Blockly 按最终宽度填满。
    const stageSizeResizeTimerRef = React.useRef(null);
    const stageSizeFirstRef = React.useRef(true);
    useEffect(() => {
        if (stageSizeFirstRef.current) {
            stageSizeFirstRef.current = false;
            return undefined;
        }
        if (stageSizeResizeTimerRef.current) clearTimeout(stageSizeResizeTimerRef.current);
        stageSizeResizeTimerRef.current = setTimeout(() => {
            window.dispatchEvent(new Event('resize'));
            stageSizeResizeTimerRef.current = null;
        }, 340);
        return () => {
            if (stageSizeResizeTimerRef.current) clearTimeout(stageSizeResizeTimerRef.current);
        };
    }, [stageSizeMode]);

    // ASTO: 编辑器主题切换时同步给打包器 iframe，src 保持不变，避免重载打包器
    const packagerAppearance = getPackagerThemeInfo(theme);
    const packagerOpen = !!(astoWindows && astoWindows.packager);
    const syncPackagerTheme = () => {
        const iframe = document.querySelector('iframe[data-asto-packager="true"]');
        if (!iframe || !iframe.contentWindow) return;
        try {
            iframe.contentWindow.postMessage({
                type: 'asto:theme',
                theme: packagerAppearance.theme,
                accent: packagerAppearance.accent
            }, '*');
        } catch (e) { /* 跨域或尚未就绪时忽略 */ }
    };
    useEffect(() => {
        syncPackagerTheme();
    }, [packagerAppearance.theme, packagerAppearance.accent, packagerOpen]);

    if (children) {
        return <Box {...componentProps}>{children}</Box>;
    }

    const tabClassNames = {
        tabs: styles.tabs,
        tab: classNames(tabStyles.reactTabsTab, styles.tab),
        tabList: classNames(tabStyles.reactTabsTabList, styles.tabList),
        tabPanel: classNames(tabStyles.reactTabsTabPanel, styles.tabPanel),
        tabPanelSelected: classNames(tabStyles.reactTabsTabPanelSelected, styles.isSelected),
        tabSelected: classNames(tabStyles.reactTabsTabSelected, styles.isSelected)
    };

    // ASTO: 按住 Ctrl 划过侧边标签即切换到对应工作区（无需点击）
    const handleTabCtrlHover = index => event => {
        if (event.ctrlKey || event.metaKey) onActivateTab(index);
    };

    const unconstrainedWidth = (
        UNCONSTRAINED_NON_STAGE_WIDTH +
        FIXED_WIDTH +
        Math.max(0, customStageSize.width - FIXED_WIDTH)
    );
    return (<MediaQuery minWidth={unconstrainedWidth}>{isUnconstrained => {
        const stageSize = resolveStageSize(stageSizeMode, isUnconstrained);

        // ASTO: 打包器 / 插件设置以编辑器内可拖动窗口打开（iframe 嵌入本地页面）
        const closePackager = () => dispatch && dispatch(closeAstoWindow('packager'));
        const closeAddons = () => dispatch && dispatch(closeAstoWindow('addons'));
        const astoIframeWindows = (
            <React.Fragment>
                {astoWindows && astoWindows.packager ? (
                    <AstoWindow
                        title="打包器"
                        onRequestClose={closePackager}
                        initialWidth={920}
                        initialHeight={720}
                    >
                        <iframe
                            title="打包器"
                            data-asto-packager="true"
                            src={`${basePath}packager.html?import_from=${encodeURIComponent(location.origin)}`}
                            onLoad={syncPackagerTheme}
                            style={{flex: 1, width: '100%', border: 0}}
                        />
                    </AstoWindow>
                ) : null}
                {astoWindows && astoWindows.addons ? (
                    <AstoWindow
                        title="插件设置"
                        onRequestClose={closeAddons}
                        initialWidth={900}
                        initialHeight={700}
                    >
                        <iframe
                            title="插件设置"
                            src={`${basePath}addons.html${astoWindows.addonsHash ? `#${astoWindows.addonsHash}` : ''}`}
                            style={{flex: 1, width: '100%', border: 0}}
                        />
                    </AstoWindow>
                ) : null}
            </React.Fragment>
        );

        const alwaysEnabledModals = (
            <React.Fragment>
                {astoIframeWindows}
                <TWSecurityManager securityManager={securityManager} />
                <TWRestorePointManager />
                {usernameModalVisible && <TWUsernameModal />}
                {settingsModalVisible && <TWSettingsModal />}
                {customExtensionModalVisible && <TWCustomExtensionModal />}
                {fontsModalVisible && <TWFontsModal />}
                {unknownPlatformModalVisible && <TWUnknownPlatformModal />}
                {invalidProjectModalVisible && <TWInvalidProjectModal />}
            </React.Fragment>
        );

        return isPlayerOnly ? (
            <React.Fragment>
                {/* TW: When the window is fullscreen, use an element to display the background color */}
                {/* The default color for transparency is inconsistent between browsers and there isn't an existing */}
                {/* element for us to style that fills the entire screen. */}
                {isWindowFullScreen ? (
                    <div
                        className={styles.fullscreenBackground}
                        style={{
                            backgroundColor: fullscreenBackgroundColor
                        }}
                    />
                ) : null}
                <StageWrapper
                    isFullScreen={isFullScreen}
                    isEmbedded={isEmbedded}
                    isRendererSupported={isRendererSupported()}
                    isRtl={isRtl}
                    loading={loading}
                    stageSize={STAGE_SIZE_MODES.full}
                    vm={vm}
                >
                    {alertsVisible ? (
                        <Alerts className={styles.alertsContainer} />
                    ) : null}
                </StageWrapper>
                {alwaysEnabledModals}
            </React.Fragment>
        ) : (
            <Box
                className={styles.pageWrapper}
                dir={isRtl ? 'rtl' : 'ltr'}
                style={{
                    minWidth: 1024 + Math.max(0, customStageSize.width - 480),
                    minHeight: 640 + Math.max(0, customStageSize.height - 360)
                }}
                {...componentProps}
            >
                {alwaysEnabledModals}
                {telemetryModalVisible ? (
                    <TelemetryModal
                        isRtl={isRtl}
                        isTelemetryEnabled={isTelemetryEnabled}
                        onCancel={onTelemetryModalCancel}
                        onOptIn={onTelemetryModalOptIn}
                        onOptOut={onTelemetryModalOptOut}
                        onRequestClose={onRequestCloseTelemetryModal}
                        onShowPrivacyPolicy={onShowPrivacyPolicy}
                    />
                ) : null}
                {loading ? (
                    <Loader isFullScreen />
                ) : null}
                {isCreating ? (
                    <Loader
                        isFullScreen
                        messageId="gui.loader.creating"
                    />
                ) : null}
                {isBrowserSupported() ? null : (
                    <BrowserModal
                        isRtl={isRtl}
                        onClickDesktopSettings={onClickDesktopSettings}
                    />
                )}
                {tipsLibraryVisible ? (
                    <TipsLibrary />
                ) : null}
                {cardsVisible ? (
                    <Cards />
                ) : null}
                {alertsVisible ? (
                    <Alerts className={styles.alertsContainer} />
                ) : null}
                {connectionModalVisible ? (
                    <ConnectionModal
                        vm={vm}
                    />
                ) : null}
                {costumeLibraryVisible ? (
                    <CostumeLibrary
                        vm={vm}
                        onRequestClose={onRequestCloseCostumeLibrary}
                    />
                ) : null}
                {backdropLibraryVisible ? (
                    <BackdropLibrary
                        vm={vm}
                        onRequestClose={onRequestCloseBackdropLibrary}
                    />
                ) : null}
                <MenuBar
                    accountNavOpen={accountNavOpen}
                    authorId={authorId}
                    authorThumbnailUrl={authorThumbnailUrl}
                    authorUsername={authorUsername}
                    canChangeLanguage={canChangeLanguage}
                    canChangeTheme={canChangeTheme}
                    canCreateCopy={canCreateCopy}
                    canCreateNew={canCreateNew}
                    canEditTitle={canEditTitle}
                    canManageFiles={canManageFiles}
                    canRemix={canRemix}
                    canSave={canSave}
                    canShare={canShare}
                    className={styles.menuBarPosition}
                    enableCommunity={enableCommunity}
                    isShared={isShared}
                    isTotallyNormal={isTotallyNormal}
                    logo={logo}
                    renderLogin={renderLogin}
                    showComingSoon={showComingSoon}
                    showOpenFilePicker={showOpenFilePicker}
                    showSaveFilePicker={showSaveFilePicker}
                    onClickAbout={onClickAbout}
                    onClickAccountNav={onClickAccountNav}
                    onClickAddonSettings={onClickAddonSettings}
                    onClickDesktopSettings={onClickDesktopSettings}
                    onClickNewWindow={onClickNewWindow}
                    onClickPackager={onClickPackager}
                    onClickLogo={onClickLogo}
                    onCloseAccountNav={onCloseAccountNav}
                    onLogOut={onLogOut}
                    onOpenRegistration={onOpenRegistration}
                    onProjectTelemetryEvent={onProjectTelemetryEvent}
                    onSeeCommunity={onSeeCommunity}
                    onShare={onShare}
                    onStartSelectingFileUpload={onStartSelectingFileUpload}
                    onToggleLoginOpen={onToggleLoginOpen}
                />
                <Box className={styles.bodyWrapper}>
                    <Box className={styles.flexWrapper}>
                        <Box className={styles.editorWrapper}>
                            <AstoMusicSpectrum />
                            <Tabs
                                forceRenderTabPanel
                                className={tabClassNames.tabs}
                                selectedIndex={activeTabIndex}
                                selectedTabClassName={tabClassNames.tabSelected}
                                selectedTabPanelClassName={tabClassNames.tabPanelSelected}
                                onSelect={onActivateTab}
                            >
                                <TabList className={tabClassNames.tabList}>
                                    <Tab
                                        className={tabClassNames.tab}
                                        onMouseEnter={handleTabCtrlHover(0)}
                                    >
                                        <img
                                            draggable={false}
                                            src={codeIcon()}
                                        />
                                        <FormattedMessage
                                            defaultMessage="Code"
                                            description="Button to get to the code panel"
                                            id="gui.gui.codeTab"
                                        />
                                    </Tab>
                                    <Tab
                                        className={tabClassNames.tab}
                                        onClick={onActivateCostumesTab}
                                        onMouseEnter={handleTabCtrlHover(1)}
                                    >
                                        <img
                                            draggable={false}
                                            src={costumesIcon()}
                                        />
                                        {targetIsStage ? (
                                            <FormattedMessage
                                                defaultMessage="Backdrops"
                                                description="Button to get to the backdrops panel"
                                                id="gui.gui.backdropsTab"
                                            />
                                        ) : (
                                            <FormattedMessage
                                                defaultMessage="Costumes"
                                                description="Button to get to the costumes panel"
                                                id="gui.gui.costumesTab"
                                            />
                                        )}
                                    </Tab>
                                    <Tab
                                        className={tabClassNames.tab}
                                        onClick={onActivateSoundsTab}
                                        onMouseEnter={handleTabCtrlHover(2)}
                                    >
                                        <img
                                            draggable={false}
                                            src={soundsIcon()}
                                        />
                                        <FormattedMessage
                                            defaultMessage="Sounds"
                                            description="Button to get to the sounds panel"
                                            id="gui.gui.soundsTab"
                                        />
                                    </Tab>
                                    <Tab
                                        className={tabClassNames.tab}
                                        onMouseEnter={handleTabCtrlHover(PROJECT_TAB_INDEX)}
                                    >
                                        <img
                                            draggable={false}
                                            src={projectIcon()}
                                        />
                                        <FormattedMessage
                                            defaultMessage="工程"
                                            description="Button to get to the project file explorer"
                                            id="gui.gui.projectTab"
                                        />
                                    </Tab>
                                </TabList>
                                <TabPanel className={tabClassNames.tabPanel}>
                                    <Box className={styles.blocksWrapper}>
                                        <Blocks
                                            key={`${blocksId}/${theme.id}`}
                                            canUseCloud={canUseCloud}
                                            grow={1}
                                            isVisible={blocksTabVisible}
                                            options={{
                                                media: `${basePath}static/${theme.getBlocksMediaFolder()}/`
                                            }}
                                            stageSize={stageSize}
                                            onOpenCustomExtensionModal={onOpenCustomExtensionModal}
                                            theme={theme}
                                            vm={vm}
                                        />
                                    </Box>
                                    <Box className={styles.extensionButtonContainer}>
                                        <button
                                            className={styles.extensionButton}
                                            title={intl.formatMessage(messages.addExtension)}
                                            onClick={onExtensionButtonClick}
                                        >
                                            <img
                                                className={styles.extensionButtonIcon}
                                                draggable={false}
                                                src={addExtensionIcon}
                                            />
                                        </button>
                                    </Box>
                                    <Box className={styles.watermark}>
                                        <Watermark />
                                    </Box>
                                </TabPanel>
                                <TabPanel className={tabClassNames.tabPanel}>
                                    {costumesTabVisible ? <CostumeTab
                                        vm={vm}
                                    /> : null}
                                </TabPanel>
                                <TabPanel className={tabClassNames.tabPanel}>
                                    {soundsTabVisible ? <SoundTab vm={vm} /> : null}
                                </TabPanel>
                                <TabPanel className={tabClassNames.tabPanel}>
                                    <AstoProjectExplorer
                                        active={activeTabIndex === PROJECT_TAB_INDEX}
                                        projectTitle={projectTitle}
                                        vm={vm}
                                        onClose={() => onActivateTab(BLOCKS_TAB_INDEX)}
                                    />
                                </TabPanel>
                            </Tabs>
                            {backpackVisible ? (
                                <Backpack host={backpackHost} />
                            ) : null}
                        </Box>

                        <Box className={classNames(styles.stageAndTargetWrapper, styles[stageSize])}>
                            <StageWrapper
                                isFullScreen={isFullScreen}
                                isRendererSupported={isRendererSupported()}
                                isRtl={isRtl}
                                stageSize={stageSize}
                                vm={vm}
                            />
                            <Box className={styles.targetWrapper}>
                                <TargetPane
                                    stageSize={stageSize}
                                    vm={vm}
                                />
                            </Box>
                        </Box>
                    </Box>
                </Box>
                <DragLayer />
                {/* Bilup 实时协作（ASTO MQTT 节点） */}
                <BilupCollabModal vm={vm} />
                {/* ASTO: 八音盒弹窗（内嵌 rsmisic 站点，无灵动岛） */}
                <AstoMusicBox />
                {/* ASTO: 编辑器命令终端（含手动蓝屏） */}
                <AstoTerminal vm={vm} />
                {/* ASTO: 底部 DOCK —— 快速启动与窗口管理枢纽 */}
                <AstoDock
                    visible={!loading && !isCreating}
                    onOpenPackager={onClickPackager}
                    onOpenAddons={onClickAddonSettings}
                    onOpenSettings={() => dispatch && dispatch(openSettingsModal())}
                />
            </Box>
        );
    }}</MediaQuery>);
};

GUIComponent.propTypes = {
    astoWindows: PropTypes.shape({
        packager: PropTypes.bool,
        addons: PropTypes.bool,
        addonsHash: PropTypes.string
    }),
    dispatch: PropTypes.func,
    projectTitle: PropTypes.string,
    accountNavOpen: PropTypes.bool,
    activeTabIndex: PropTypes.number,
    authorId: PropTypes.oneOfType([PropTypes.string, PropTypes.bool]), // can be false
    authorThumbnailUrl: PropTypes.string,
    authorUsername: PropTypes.oneOfType([PropTypes.string, PropTypes.bool]), // can be false
    backdropLibraryVisible: PropTypes.bool,
    backpackHost: PropTypes.string,
    backpackVisible: PropTypes.bool,
    basePath: PropTypes.string,
    blocksTabVisible: PropTypes.bool,
    blocksId: PropTypes.string,
    canChangeLanguage: PropTypes.bool,
    canChangeTheme: PropTypes.bool,
    canCreateCopy: PropTypes.bool,
    canCreateNew: PropTypes.bool,
    canEditTitle: PropTypes.bool,
    canManageFiles: PropTypes.bool,
    canRemix: PropTypes.bool,
    canSave: PropTypes.bool,
    canShare: PropTypes.bool,
    canUseCloud: PropTypes.bool,
    cardsVisible: PropTypes.bool,
    children: PropTypes.node,
    costumeLibraryVisible: PropTypes.bool,
    costumesTabVisible: PropTypes.bool,
    customStageSize: PropTypes.shape({
        width: PropTypes.number,
        height: PropTypes.number
    }),
    enableCommunity: PropTypes.bool,
    intl: intlShape.isRequired,
    isCreating: PropTypes.bool,
    isEmbedded: PropTypes.bool,
    isFullScreen: PropTypes.bool,
    isPlayerOnly: PropTypes.bool,
    isRtl: PropTypes.bool,
    isShared: PropTypes.bool,
    isWindowFullScreen: PropTypes.bool,
    isTotallyNormal: PropTypes.bool,
    loading: PropTypes.bool,
    logo: PropTypes.string,
    onActivateCostumesTab: PropTypes.func,
    onActivateSoundsTab: PropTypes.func,
    onActivateTab: PropTypes.func,
    onClickAccountNav: PropTypes.func,
    onClickAddonSettings: PropTypes.func,
    onClickDesktopSettings: PropTypes.func,
    onClickNewWindow: PropTypes.func,
    onClickPackager: PropTypes.func,
    onClickLogo: PropTypes.func,
    onCloseAccountNav: PropTypes.func,
    onExtensionButtonClick: PropTypes.func,
    onOpenCustomExtensionModal: PropTypes.func,
    onLogOut: PropTypes.func,
    onOpenRegistration: PropTypes.func,
    onRequestCloseBackdropLibrary: PropTypes.func,
    onRequestCloseCostumeLibrary: PropTypes.func,
    onRequestCloseTelemetryModal: PropTypes.func,
    onSeeCommunity: PropTypes.func,
    onShare: PropTypes.func,
    onShowPrivacyPolicy: PropTypes.func,
    onStartSelectingFileUpload: PropTypes.func,
    onTabSelect: PropTypes.func,
    onTelemetryModalCancel: PropTypes.func,
    onTelemetryModalOptIn: PropTypes.func,
    onTelemetryModalOptOut: PropTypes.func,
    onToggleLoginOpen: PropTypes.func,
    renderLogin: PropTypes.func,
    securityManager: PropTypes.shape({}),
    showComingSoon: PropTypes.bool,
    showOpenFilePicker: PropTypes.func,
    showSaveFilePicker: PropTypes.func,
    soundsTabVisible: PropTypes.bool,
    stageSizeMode: PropTypes.oneOf(Object.keys(STAGE_SIZE_MODES)),
    targetIsStage: PropTypes.bool,
    telemetryModalVisible: PropTypes.bool,
    theme: PropTypes.instanceOf(Theme),
    tipsLibraryVisible: PropTypes.bool,
    usernameModalVisible: PropTypes.bool,
    settingsModalVisible: PropTypes.bool,
    customExtensionModalVisible: PropTypes.bool,
    fontsModalVisible: PropTypes.bool,
    unknownPlatformModalVisible: PropTypes.bool,
    invalidProjectModalVisible: PropTypes.bool,
    vm: PropTypes.instanceOf(VM).isRequired
};
GUIComponent.defaultProps = {
    backpackHost: null,
    backpackVisible: false,
    basePath: './',
    blocksId: 'original',
    canChangeLanguage: true,
    canChangeTheme: true,
    canCreateNew: false,
    canEditTitle: false,
    canManageFiles: true,
    canRemix: false,
    canSave: false,
    canCreateCopy: false,
    canShare: false,
    canUseCloud: false,
    enableCommunity: false,
    isCreating: false,
    isShared: false,
    isTotallyNormal: false,
    loading: false,
    showComingSoon: false,
    stageSizeMode: STAGE_SIZE_MODES.large
};

const mapStateToProps = state => ({
    astoWindows: state.scratchGui.astoWindows,
    customStageSize: state.scratchGui.customStageSize,
    isWindowFullScreen: state.scratchGui.tw.isWindowFullScreen,
    // This is the button's mode, as opposed to the actual current state
    blocksId: state.scratchGui.timeTravel.year.toString(),
    stageSizeMode: state.scratchGui.stageSize.stageSize,
    theme: state.scratchGui.theme.theme,
    projectTitle: state.scratchGui.projectTitle
});

export default injectIntl(connect(
    mapStateToProps
)(GUIComponent));
